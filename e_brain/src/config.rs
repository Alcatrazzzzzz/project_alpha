//! Runtime configuration read from the environment.

use std::env;
use std::net::SocketAddr;
use std::path::PathBuf;

use fastembed::EmbeddingModel;

use crate::kafka::config::KafkaConfig;
use crate::shared::error::AppError;

/// Default SQLite database used when `DATABASE_URL` is not set.
const DEFAULT_DATABASE_URL: &str = "sqlite:memory.db";
/// Default embedding model used when `EMBEDDING_MODEL` is not set.
const DEFAULT_EMBEDDING_MODEL: &str = "multilingual-e5-small";
/// Default HTTP bind address used when `BIND_ADDR` is not set.
const DEFAULT_BIND_ADDR: &str = "127.0.0.1:8081";
/// Default directory with the built web UI used when `WEB_DIST_DIR` is not set.
const DEFAULT_WEB_DIST_DIR: &str = "web/dist";
/// Default S3 region used when `S3_REGION` is not set.
const DEFAULT_S3_REGION: &str = "us-east-1";

/// Default number of simultaneous outbound link fetches.
const DEFAULT_LINK_FETCH_CONCURRENCY: usize = 4;

/// Settings for the SSRF-safe link preview fetcher.
#[derive(Debug, Clone)]
pub(crate) struct LinkFetchConfig {
    /// Maximum simultaneous outbound requests.
    pub(crate) max_concurrency: usize,
}

impl LinkFetchConfig {
    fn from_env() -> Self {
        let max_concurrency = env::var("LINK_FETCH_MAX_CONCURRENCY")
            .ok()
            .and_then(|value| value.trim().parse::<usize>().ok())
            .filter(|value| (1..=16).contains(value))
            .unwrap_or(DEFAULT_LINK_FETCH_CONCURRENCY);

        Self { max_concurrency }
    }
}

/// S3-compatible storage settings for event attachments.
#[derive(Debug, Clone)]
pub(crate) struct StorageConfig {
    /// Custom endpoint, such as `http://localhost:9000` for MinIO.
    pub(crate) endpoint: Option<String>,
    /// Region used for request signing.
    pub(crate) region: String,
    /// Bucket shared with the scheduler.
    pub(crate) bucket: String,
    /// Explicit access key; falls back to the standard AWS chain when unset.
    pub(crate) access_key_id: Option<String>,
    /// Explicit secret key; falls back to the standard AWS chain when unset.
    pub(crate) secret_access_key: Option<String>,
    /// Whether to address the bucket as a path segment (required by MinIO).
    pub(crate) force_path_style: bool,
}

impl StorageConfig {
    /// Reads S3 settings from the environment; `None` when `S3_BUCKET` is unset.
    fn from_env() -> Option<Self> {
        let bucket = env::var("S3_BUCKET").ok()?.trim().to_owned();
        if bucket.is_empty() {
            return None;
        }

        Some(Self {
            endpoint: env::var("S3_ENDPOINT")
                .ok()
                .map(|value| value.trim().to_owned())
                .filter(|value| !value.is_empty()),
            region: env::var("S3_REGION").unwrap_or_else(|_| DEFAULT_S3_REGION.to_owned()),
            bucket,
            access_key_id: env::var("S3_ACCESS_KEY_ID")
                .ok()
                .filter(|value| !value.trim().is_empty()),
            secret_access_key: env::var("S3_SECRET_ACCESS_KEY")
                .ok()
                .filter(|value| !value.trim().is_empty()),
            force_path_style: env::var("S3_FORCE_PATH_STYLE")
                .map(|value| matches!(value.trim().to_ascii_lowercase().as_str(), "1" | "true"))
                .unwrap_or(true),
        })
    }
}

/// Service configuration read from the environment.
#[derive(Debug)]
pub(crate) struct Config {
    /// SQLite connection URL.
    pub(crate) database_url: String,
    /// Model passed to fastembed.
    pub(crate) embedding_model: EmbeddingModel,
    /// Canonical model identifier stored with embeddings.
    pub(crate) embedding_model_id: &'static str,
    /// Address the HTTP server binds to.
    pub(crate) bind_addr: SocketAddr,
    /// Directory with the built web UI; served when it contains `index.html`.
    pub(crate) web_dist_dir: PathBuf,
    /// Kafka consumer settings.
    pub(crate) kafka: KafkaConfig,
    /// Link preview fetch settings.
    pub(crate) link_fetch: LinkFetchConfig,
    /// Attachment storage; `None` disables attachment endpoints.
    pub(crate) storage: Option<StorageConfig>,
}

impl Config {
    /// Reads `DATABASE_URL`, `EMBEDDING_MODEL`, `BIND_ADDR`, `WEB_DIST_DIR`, and the
    /// `S3_*` attachment settings from the environment.
    ///
    /// # Errors
    ///
    /// Returns [`AppError::Config`] for an unsupported model or an unparsable bind address.
    pub(crate) fn from_env() -> Result<Self, AppError> {
        let database_url =
            env::var("DATABASE_URL").unwrap_or_else(|_| DEFAULT_DATABASE_URL.to_owned());
        let model_name =
            env::var("EMBEDDING_MODEL").unwrap_or_else(|_| DEFAULT_EMBEDDING_MODEL.to_owned());
        let bind_addr = env::var("BIND_ADDR").unwrap_or_else(|_| DEFAULT_BIND_ADDR.to_owned());
        let web_dist_dir =
            env::var("WEB_DIST_DIR").unwrap_or_else(|_| DEFAULT_WEB_DIST_DIR.to_owned());

        let (embedding_model, embedding_model_id) = parse_model(&model_name)?;
        let bind_addr = bind_addr.parse().map_err(|_| {
            AppError::Config(format!(
                "BIND_ADDR `{bind_addr}` is not a valid socket address"
            ))
        })?;

        Ok(Self {
            database_url,
            embedding_model,
            embedding_model_id,
            bind_addr,
            web_dist_dir: PathBuf::from(web_dist_dir),
            kafka: KafkaConfig::from_env(),
            link_fetch: LinkFetchConfig::from_env(),
            storage: StorageConfig::from_env(),
        })
    }
}

/// Maps the configured model name to a fastembed model and its canonical identifier.
fn parse_model(name: &str) -> Result<(EmbeddingModel, &'static str), AppError> {
    match name {
        "multilingual-e5-small" | "intfloat/multilingual-e5-small" => Ok((
            EmbeddingModel::MultilingualE5Small,
            "intfloat/multilingual-e5-small",
        )),
        other => Err(AppError::Config(format!(
            "unsupported EMBEDDING_MODEL `{other}`"
        ))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_multilingual_e5_small() {
        let (model, model_id) = parse_model("multilingual-e5-small").expect("known model");

        assert!(matches!(model, EmbeddingModel::MultilingualE5Small));
        assert_eq!(model_id, "intfloat/multilingual-e5-small");
    }

    #[test]
    fn rejects_unknown_model() {
        assert!(matches!(
            parse_model("unknown-model"),
            Err(AppError::Config(_))
        ));
    }
}
