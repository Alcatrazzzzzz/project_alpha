//! SSRF-safe HTTP fetching for the link preview feature.
//!
//! Only public `http`/`https` resources are reachable: URLs are validated before
//! every request, a custom DNS resolver rejects hosts that resolve to non-public
//! addresses, and redirects are checked one by one. Bodies are streamed and capped
//! so a lying `Content-Length` cannot exhaust memory.

use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;

use futures_util::StreamExt;
use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use reqwest::header::{ACCEPT, ACCEPT_ENCODING, CONTENT_TYPE};
use reqwest::redirect::Policy;
use tokio::sync::Semaphore;
use url::{Host, Url};

use crate::shared::error::AppError;

/// Maximum HTML body accepted from a page.
const MAX_HTML_BYTES: usize = 2 * 1024 * 1024;
/// Hard ceiling for one downloaded file.
pub(crate) const MAX_DOWNLOAD_BYTES: usize = 25 * 1024 * 1024;
/// Redirects accepted before the request fails.
const MAX_REDIRECTS: usize = 3;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(60);
const DNS_TIMEOUT: Duration = Duration::from_secs(5);
const USER_AGENT: &str = "e_brain-link-preview/0.1";

/// A successfully fetched HTML page.
#[derive(Debug)]
pub(crate) struct FetchedPage {
    /// URL after redirects.
    pub(crate) url: Url,
    /// Decoded HTML.
    pub(crate) html: String,
}

/// A downloaded candidate file.
#[derive(Debug)]
pub(crate) struct DownloadedFile {
    /// URL after redirects.
    pub(crate) url: Url,
    /// Content type reported by the server, if any.
    pub(crate) content_type: Option<String>,
    /// File bytes.
    pub(crate) bytes: Vec<u8>,
}

/// HTTP client with SSRF guards and a concurrency cap.
#[derive(Clone)]
pub(crate) struct LinkFetcher {
    client: reqwest::Client,
    permits: Arc<Semaphore>,
    allow_loopback: bool,
}

impl LinkFetcher {
    /// Builds the production fetcher.
    ///
    /// # Errors
    ///
    /// Returns [`AppError::Upstream`] when the HTTP client cannot be built.
    pub(crate) fn new(max_concurrency: usize) -> Result<Self, AppError> {
        Self::build(max_concurrency, false)
    }

    /// Builds a fetcher that may reach a local test server.
    #[cfg(test)]
    pub(crate) fn for_tests(max_concurrency: usize) -> Result<Self, AppError> {
        Self::build(max_concurrency, true)
    }

    fn build(max_concurrency: usize, allow_loopback: bool) -> Result<Self, AppError> {
        let policy = Policy::custom(move |attempt| {
            if attempt.previous().len() >= MAX_REDIRECTS {
                return attempt.error("too many redirects");
            }
            if validate_url(attempt.url().clone(), allow_loopback).is_err() {
                return attempt.error("redirect target is not allowed");
            }

            attempt.follow()
        });

        let client = reqwest::Client::builder()
            .dns_resolver(Arc::new(PublicResolver { allow_loopback }))
            .redirect(policy)
            .no_proxy()
            .connect_timeout(CONNECT_TIMEOUT)
            .timeout(REQUEST_TIMEOUT)
            .user_agent(USER_AGENT)
            .build()
            .map_err(|error| {
                AppError::Upstream(format!("could not build the HTTP client: {error}"))
            })?;

        Ok(Self {
            client,
            permits: Arc::new(Semaphore::new(max_concurrency.max(1))),
            allow_loopback,
        })
    }

    /// Fetches and decodes a public HTML page.
    ///
    /// # Errors
    ///
    /// Returns [`AppError::BadRequest`] when the URL violates the fetch policy or
    /// the response is not HTML, and [`AppError::Upstream`] when the request fails.
    pub(crate) async fn fetch_page(&self, raw_url: &str) -> Result<FetchedPage, AppError> {
        let url = parse_url(raw_url, self.allow_loopback)?;
        let _permit = self.acquire().await?;

        let response = self
            .client
            .get(url)
            .header(ACCEPT, "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1")
            .header(ACCEPT_ENCODING, "identity")
            .send()
            .await
            .map_err(map_request_error)?;

        let status = response.status();
        if !status.is_success() {
            return Err(AppError::Upstream(format!(
                "the page returned HTTP {status}"
            )));
        }

        let final_url = validate_url(response.url().clone(), self.allow_loopback)?;
        let content_type = header_value(&response, CONTENT_TYPE);
        let is_html = content_type
            .as_deref()
            .and_then(first_token)
            .map(|mime| mime == "text/html" || mime == "application/xhtml+xml")
            .unwrap_or(false);
        if !is_html {
            return Err(AppError::BadRequest(
                "the link does not point to an HTML page".to_owned(),
            ));
        }

        let body = read_capped(response, MAX_HTML_BYTES, "the page").await?;
        let html = decode_html(&body, content_type.as_deref());

        Ok(FetchedPage {
            url: final_url,
            html,
        })
    }

    /// Downloads one candidate file with a hard byte limit.
    ///
    /// # Errors
    ///
    /// Returns [`AppError::BadRequest`] when the URL violates the fetch policy or
    /// the file is oversized, and [`AppError::Upstream`] when the request fails.
    pub(crate) async fn download(
        &self,
        raw_url: &str,
        max_bytes: usize,
    ) -> Result<DownloadedFile, AppError> {
        let url = parse_url(raw_url, self.allow_loopback)?;
        let _permit = self.acquire().await?;

        let response = self
            .client
            .get(url)
            .header(ACCEPT_ENCODING, "identity")
            .send()
            .await
            .map_err(map_request_error)?;

        let status = response.status();
        if !status.is_success() {
            return Err(AppError::Upstream(format!(
                "the file returned HTTP {status}"
            )));
        }

        let final_url = validate_url(response.url().clone(), self.allow_loopback)?;
        let content_type = header_value(&response, CONTENT_TYPE);
        if let Some(mime) = content_type.as_deref().and_then(first_token)
            && matches!(
                mime.as_str(),
                "text/html"
                    | "application/xhtml+xml"
                    | "text/javascript"
                    | "application/javascript"
                    | "image/svg+xml"
            )
        {
            return Err(AppError::BadRequest(
                "the link does not point to a downloadable file".to_owned(),
            ));
        }

        let limit = max_bytes.clamp(1, MAX_DOWNLOAD_BYTES);
        let bytes = read_capped(response, limit, "the file").await?;

        Ok(DownloadedFile {
            url: final_url,
            content_type,
            bytes,
        })
    }

    async fn acquire(&self) -> Result<tokio::sync::SemaphorePermit<'_>, AppError> {
        self.permits
            .acquire()
            .await
            .map_err(|_| AppError::Upstream("the fetch queue is unavailable".to_owned()))
    }
}

/// Parses and validates a user-supplied URL.
pub(crate) fn parse_url(raw: &str, allow_loopback: bool) -> Result<Url, AppError> {
    let url = Url::parse(raw.trim())
        .map_err(|_| AppError::BadRequest("the link is not a valid URL".to_owned()))?;

    validate_url(url, allow_loopback)
}

/// Applies the fetch policy to an absolute URL.
fn validate_url(url: Url, allow_loopback: bool) -> Result<Url, AppError> {
    if !matches!(url.scheme(), "http" | "https") {
        return Err(AppError::BadRequest(
            "only http and https links are supported".to_owned(),
        ));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(AppError::BadRequest(
            "links with credentials are not allowed".to_owned(),
        ));
    }
    if let Some(port) = url.port()
        && !allow_loopback
        && port != 80
        && port != 443
    {
        return Err(AppError::BadRequest(
            "only ports 80 and 443 are allowed".to_owned(),
        ));
    }

    match url.host() {
        Some(Host::Domain(domain)) => {
            let domain = domain.trim_end_matches('.').to_ascii_lowercase();
            if domain == "localhost"
                || domain.ends_with(".localhost")
                || domain.ends_with(".local")
                || domain.ends_with(".internal")
                || domain.ends_with(".home.arpa")
            {
                return Err(AppError::BadRequest(
                    "local hosts are not allowed".to_owned(),
                ));
            }
        }
        Some(Host::Ipv4(address)) => {
            if !is_public_ip(IpAddr::V4(address), allow_loopback) {
                return Err(AppError::BadRequest(
                    "private addresses are not allowed".to_owned(),
                ));
            }
        }
        Some(Host::Ipv6(address)) => {
            if !is_public_ip(IpAddr::V6(address), allow_loopback) {
                return Err(AppError::BadRequest(
                    "private addresses are not allowed".to_owned(),
                ));
            }
        }
        None => {
            return Err(AppError::BadRequest("the link has no host".to_owned()));
        }
    }

    Ok(url)
}

/// Whether an address is routable on the public internet.
///
/// `allow_loopback` is only true in tests, where a local server is fetched.
pub(crate) fn is_public_ip(ip: IpAddr, allow_loopback: bool) -> bool {
    match ip {
        IpAddr::V4(address) => {
            if allow_loopback && address.is_loopback() {
                return true;
            }
            is_public_v4(address)
        }
        IpAddr::V6(address) => {
            if let Some(mapped) = address.to_ipv4_mapped() {
                return is_public_ip(IpAddr::V4(mapped), allow_loopback);
            }
            if allow_loopback && address.is_loopback() {
                return true;
            }
            is_public_v6(address)
        }
    }
}

fn is_public_v4(address: std::net::Ipv4Addr) -> bool {
    let octets = address.octets();
    !(address.is_unspecified()
        || address.is_loopback()
        || address.is_private()
        || address.is_link_local()
        || address.is_broadcast()
        || address.is_multicast()
        || is_reserved_v4(octets)
        || octets[0] == 0
        || (octets[0] == 100 && (64..=127).contains(&octets[1]))
        || (octets[0] == 192 && octets[1] == 0 && octets[2] == 0)
        || (octets[0] == 192 && octets[1] == 88 && octets[2] == 99)
        || (octets[0] == 198 && (octets[1] == 18 || octets[1] == 19))
        || octets[0] >= 240)
}

fn is_reserved_v4(octets: [u8; 4]) -> bool {
    matches!(
        (octets[0], octets[1], octets[2]),
        (192, 0, 2) | (198, 51, 100) | (203, 0, 113)
    )
}

fn is_public_v6(address: std::net::Ipv6Addr) -> bool {
    let segments = address.segments();
    // Reject 6to4 and NAT64 prefixes: they embed an IPv4 address that may be private.
    let is_6to4 = segments[0] == 0x2002;
    let is_nat64 =
        segments[0] == 0x0064 && segments[1] == 0xff9b && (segments[2] == 0 || segments[2] == 1);
    let is_documentation = segments[0] == 0x2001 && segments[1] == 0x0db8;

    !(address.is_unspecified()
        || address.is_loopback()
        || address.is_unique_local()
        || address.is_unicast_link_local()
        || is_documentation
        || address.is_multicast()
        || is_6to4
        || is_nat64)
}

/// Resolver that only returns globally routable addresses.
struct PublicResolver {
    allow_loopback: bool,
}

impl Resolve for PublicResolver {
    fn resolve(&self, name: Name) -> Resolving {
        let allow_loopback = self.allow_loopback;
        Box::pin(async move {
            let host = name.as_str().to_owned();
            let lookup =
                tokio::time::timeout(DNS_TIMEOUT, tokio::net::lookup_host((host.as_str(), 0)))
                    .await
                    .map_err(|_| error_box("DNS lookup timed out"))?
                    .map_err(|error| error_box(format!("DNS lookup failed: {error}")))?;

            let resolved: Vec<SocketAddr> = lookup.collect();
            if resolved.is_empty() {
                return Err(error_box("the host resolved to no addresses"));
            }
            if resolved
                .iter()
                .any(|address| !is_public_ip(address.ip(), allow_loopback))
            {
                return Err(error_box("the host resolves to a non-public address"));
            }

            Ok(Box::new(resolved.into_iter()) as Addrs)
        })
    }
}

fn error_box(message: impl Into<String>) -> Box<dyn std::error::Error + Send + Sync> {
    message.into().into()
}

fn map_request_error(error: reqwest::Error) -> AppError {
    if error.is_timeout() {
        AppError::UpstreamTimeout("the remote server timed out".to_owned())
    } else if error.is_redirect() {
        AppError::BadRequest("the remote server redirected to a disallowed target".to_owned())
    } else {
        AppError::Upstream(format!("could not fetch the remote resource: {error}"))
    }
}

async fn read_capped(
    response: reqwest::Response,
    limit: usize,
    label: &str,
) -> Result<Vec<u8>, AppError> {
    let mut stream = response.bytes_stream();
    let mut body = Vec::new();

    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(map_request_error)?;
        if body.len() + chunk.len() > limit {
            return Err(AppError::BadRequest(format!(
                "{label} is larger than the {} MiB limit",
                limit / (1024 * 1024)
            )));
        }
        body.extend_from_slice(&chunk);
    }

    Ok(body)
}

fn header_value(
    response: &reqwest::Response,
    header: reqwest::header::HeaderName,
) -> Option<String> {
    response
        .headers()
        .get(header)
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned)
}

fn first_token(value: &str) -> Option<String> {
    value
        .split(';')
        .next()
        .map(|token| token.trim().to_ascii_lowercase())
        .filter(|token| !token.is_empty())
}

fn decode_html(bytes: &[u8], content_type: Option<&str>) -> String {
    let encoding = content_type
        .and_then(|value| {
            value.split(';').find_map(|part| {
                let part = part.trim();
                let label = part.strip_prefix("charset=")?.trim().trim_matches('"');
                encoding_rs::Encoding::for_label(label.as_bytes())
            })
        })
        .unwrap_or(encoding_rs::UTF_8);

    let (text, _, _) = encoding.decode(bytes);

    text.into_owned()
}

#[cfg(test)]
mod tests {
    use std::net::Ipv4Addr;

    use super::*;

    fn ip(value: &str) -> IpAddr {
        value.parse().expect("test address parses")
    }

    #[test]
    fn rejects_non_public_ipv4() {
        for address in [
            "127.0.0.1",
            "10.1.2.3",
            "172.16.0.1",
            "192.168.1.1",
            "169.254.169.254",
            "100.64.0.1",
            "0.0.0.0",
            "192.0.0.1",
            "198.18.0.1",
            "224.0.0.1",
            "255.255.255.255",
        ] {
            assert!(
                !is_public_ip(ip(address), false),
                "{address} must be rejected"
            );
        }
    }

    #[test]
    fn accepts_public_ipv4() {
        for address in ["1.1.1.1", "8.8.8.8", "93.184.216.34"] {
            assert!(
                is_public_ip(ip(address), false),
                "{address} must be allowed"
            );
        }
    }

    #[test]
    fn rejects_non_public_ipv6() {
        for address in ["::1", "::", "fc00::1", "fe80::1", "ff02::1", "2001:db8::1"] {
            assert!(
                !is_public_ip(ip(address), false),
                "{address} must be rejected"
            );
        }
        let mapped = IpAddr::V6(Ipv4Addr::new(127, 0, 0, 1).to_ipv6_mapped());
        assert!(!is_public_ip(mapped, false));
    }

    #[test]
    fn loopback_is_allowed_only_in_tests() {
        assert!(is_public_ip(ip("127.0.0.1"), true));
        assert!(is_public_ip(ip("::1"), true));
        assert!(!is_public_ip(ip("127.0.0.1"), false));
    }

    #[test]
    fn validates_url_policy() {
        assert!(parse_url("https://example.com/page", false).is_ok());
        assert!(parse_url("http://example.com:443/page", false).is_ok());
        assert!(parse_url("ftp://example.com/file", false).is_err());
        assert!(parse_url("https://user:pass@example.com/", false).is_err());
        assert!(parse_url("https://example.com:8080/", false).is_err());
        assert!(parse_url("http://localhost/", false).is_err());
        assert!(parse_url("http://127.0.0.1/", false).is_err());
        assert!(parse_url("http://example.local/", false).is_err());
        assert!(parse_url("not a url", false).is_err());
    }

    #[test]
    fn decodes_charset_from_content_type() {
        let utf8_html = "привет".as_bytes();
        assert_eq!(
            decode_html(utf8_html, Some("text/html; charset=utf-8")),
            "привет"
        );

        let windows_1251 = [0xEF, 0xF0, 0xE8, 0xE2, 0xE5, 0xF2];
        let decoded = decode_html(&windows_1251, Some("text/html; charset=windows-1251"));
        assert_eq!(decoded, "привет");
    }

    use wiremock::matchers::{method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    #[tokio::test]
    async fn fetches_html_from_a_local_server() {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/page"))
            .respond_with(
                ResponseTemplate::new(200)
                    .set_body_raw("<html><title>Hi</title></html>", "text/html"),
            )
            .mount(&server)
            .await;

        let fetcher = LinkFetcher::for_tests(2).expect("test fetcher builds");
        let page = fetcher
            .fetch_page(&format!("{}/page", server.uri()))
            .await
            .expect("page is fetched");

        assert_eq!(page.html, "<html><title>Hi</title></html>");
    }

    #[tokio::test]
    async fn rejects_non_html_pages() {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/data.json"))
            .respond_with(ResponseTemplate::new(200).set_body_raw("{}", "application/json"))
            .mount(&server)
            .await;

        let fetcher = LinkFetcher::for_tests(2).expect("test fetcher builds");
        let error = fetcher
            .fetch_page(&format!("{}/data.json", server.uri()))
            .await
            .expect_err("non-HTML is rejected");

        assert!(matches!(error, AppError::BadRequest(_)));
    }

    #[tokio::test]
    async fn aborts_oversized_pages() {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/huge"))
            .respond_with(
                ResponseTemplate::new(200)
                    .set_body_raw(vec![b'a'; MAX_HTML_BYTES + 1], "text/html"),
            )
            .mount(&server)
            .await;

        let fetcher = LinkFetcher::for_tests(2).expect("test fetcher builds");
        let error = fetcher
            .fetch_page(&format!("{}/huge", server.uri()))
            .await
            .expect_err("oversized page is rejected");

        assert!(matches!(error, AppError::BadRequest(_)));
    }

    #[tokio::test]
    async fn rejects_redirects_to_private_targets() {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/redirect"))
            .respond_with(
                ResponseTemplate::new(302).insert_header("location", "http://10.0.0.1/secret"),
            )
            .mount(&server)
            .await;

        let fetcher = LinkFetcher::for_tests(2).expect("test fetcher builds");
        let error = fetcher
            .fetch_page(&format!("{}/redirect", server.uri()))
            .await
            .expect_err("private redirect is rejected");

        assert!(matches!(error, AppError::BadRequest(_)));
    }

    #[tokio::test]
    async fn rejects_dangerous_download_content_types() {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/script"))
            .respond_with(
                ResponseTemplate::new(200).set_body_raw("alert(1)", "application/javascript"),
            )
            .mount(&server)
            .await;

        let fetcher = LinkFetcher::for_tests(2).expect("test fetcher builds");
        let error = fetcher
            .download(&format!("{}/script", server.uri()), 1024)
            .await
            .expect_err("script is rejected");

        assert!(matches!(error, AppError::BadRequest(_)));
    }

    #[tokio::test]
    async fn downloads_within_the_cap() {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/file.bin"))
            .respond_with(
                ResponseTemplate::new(200)
                    .set_body_raw(b"hello".to_vec(), "application/octet-stream"),
            )
            .mount(&server)
            .await;

        let fetcher = LinkFetcher::for_tests(2).expect("test fetcher builds");
        let file = fetcher
            .download(&format!("{}/file.bin", server.uri()), 1024)
            .await
            .expect("file downloads");

        assert_eq!(file.bytes, b"hello");
        assert_eq!(file.url.path(), "/file.bin");
    }
}
