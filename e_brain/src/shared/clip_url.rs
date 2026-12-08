//! Clip URL normalization for deduplication.

use url::Url;

use crate::shared::error::AppError;

/// Normalizes a clip URL into a stable dedup key.
///
/// Only `http` and `https` survive. The host is lowercased, the fragment is
/// dropped, tracking query parameters (`utm_*`, `fbclid`, `gclid`) are removed
/// and the remaining parameters are sorted by `(name, value)`.
///
/// # Errors
///
/// Returns [`AppError::BadRequest`] when the input is blank, uses a scheme other
/// than `http`/`https`, or cannot be parsed as a URL.
#[allow(dead_code)] // wired up by the browser-clip capture handler
pub(crate) fn normalize_url(raw: &str) -> Result<String, AppError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(AppError::BadRequest("clip url is empty".to_owned()));
    }

    let mut url = Url::parse(trimmed)
        .map_err(|error| AppError::BadRequest(format!("invalid clip url: {error}")))?;

    if !matches!(url.scheme(), "http" | "https") {
        return Err(AppError::BadRequest(format!(
            "unsupported clip url scheme: {}",
            url.scheme()
        )));
    }

    url.set_fragment(None);

    let mut params: Vec<(String, String)> = url
        .query_pairs()
        .filter(|(name, _)| !is_tracking_param(name))
        .map(|(name, value)| (name.into_owned(), value.into_owned()))
        .collect();

    if params.is_empty() {
        url.set_query(None);
    } else {
        params.sort();
        let mut pairs = url.query_pairs_mut();
        pairs.clear();
        pairs.extend_pairs(params.iter());
    }

    Ok(url.to_string())
}

/// Returns `true` when a query parameter name marks a tracking parameter.
fn is_tracking_param(name: &str) -> bool {
    let lowered = name.to_ascii_lowercase();
    lowered.starts_with("utm_") || lowered == "fbclid" || lowered == "gclid"
}

#[cfg(test)]
mod tests {
    use super::normalize_url;

    #[test]
    fn normalizes_clip_url() {
        assert_eq!(
            normalize_url("https://Example.COM/Path#frag").unwrap(),
            "https://example.com/Path"
        );
        assert_eq!(
            normalize_url("https://a.com/x?utm_source=t&b=2&a=1&fbclid=z&gclid=y").unwrap(),
            "https://a.com/x?a=1&b=2"
        );
        assert_eq!(
            normalize_url("http://a.com/p?z=1&a=2").unwrap(),
            "http://a.com/p?a=2&z=1"
        );
        assert!(normalize_url("ftp://a.com").is_err());
        assert!(normalize_url("not a url").is_err());
        assert!(normalize_url("   ").is_err());
    }
}
