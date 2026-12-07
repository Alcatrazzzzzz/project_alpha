//! One error type shared by HTTP handlers and startup code.

use axum::Json;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};

/// Every fallible operation in the service returns this type.
#[derive(Debug, thiserror::Error)]
pub(crate) enum AppError {
    /// Configuration is missing or invalid.
    #[error("configuration error: {0}")]
    Config(String),
    /// The request violates a boundary invariant.
    #[error("invalid request: {0}")]
    BadRequest(String),
    /// The requested resource does not exist.
    #[error("not found: {0}")]
    NotFound(String),
    /// The request conflicts with the current state.
    #[error("conflict: {0}")]
    Conflict(String),
    /// A database call failed.
    #[error(transparent)]
    Database(#[from] sqlx::Error),
    /// Applying embedded migrations failed.
    #[error(transparent)]
    Migration(#[from] sqlx::migrate::MigrateError),
    /// The embedding model failed.
    #[error(transparent)]
    Embedding(#[from] fastembed::Error),
    /// The blocking embedding task failed or panicked.
    #[error("embedding task failed: {0}")]
    EmbeddingTask(#[from] tokio::task::JoinError),
    /// A previous embedding panic poisoned the model mutex.
    #[error("embedding model lock poisoned")]
    EmbeddingPoisoned,
    /// The model returned no vector for a text.
    #[error("embedding model returned no vector")]
    EmptyEmbedding,
    /// Serializing request data for storage failed.
    #[error(transparent)]
    Serialization(#[from] serde_json::Error),
    /// Binding the listener or serving requests failed.
    #[error(transparent)]
    Io(#[from] std::io::Error),
    /// A Kafka client operation failed.
    #[error("kafka error: {0}")]
    Kafka(String),
    /// An object storage operation failed.
    #[error("storage error: {0}")]
    Storage(String),
    /// Fetching a remote page or file failed.
    #[error("upstream error: {0}")]
    Upstream(String),
    /// A remote request timed out.
    #[error("upstream timeout: {0}")]
    UpstreamTimeout(String),
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let (status, message) = match &self {
            Self::BadRequest(message) => (StatusCode::BAD_REQUEST, message.clone()),
            Self::NotFound(message) => (StatusCode::NOT_FOUND, message.clone()),
            Self::Conflict(message) => (StatusCode::CONFLICT, message.clone()),
            Self::Database(error @ (sqlx::Error::PoolTimedOut | sqlx::Error::PoolClosed)) => {
                tracing::error!(error = %error, "database unavailable");
                (
                    StatusCode::SERVICE_UNAVAILABLE,
                    "database unavailable".to_owned(),
                )
            }
            Self::Embedding(_)
            | Self::EmbeddingTask(_)
            | Self::EmbeddingPoisoned
            | Self::EmptyEmbedding => {
                tracing::error!(error = %self, "embedding service failed");
                (
                    StatusCode::SERVICE_UNAVAILABLE,
                    "embedding service unavailable".to_owned(),
                )
            }
            Self::Storage(_) => {
                tracing::error!(error = %self, "storage service failed");
                (
                    StatusCode::SERVICE_UNAVAILABLE,
                    "storage service unavailable".to_owned(),
                )
            }
            Self::Upstream(message) => {
                tracing::warn!(error = %self, "upstream request failed");
                (StatusCode::BAD_GATEWAY, message.clone())
            }
            Self::UpstreamTimeout(message) => {
                tracing::warn!(error = %self, "upstream request timed out");
                (StatusCode::GATEWAY_TIMEOUT, message.clone())
            }
            other => {
                tracing::error!(error = %other, "request failed");
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "internal server error".to_owned(),
                )
            }
        };

        (status, Json(serde_json::json!({ "error": message }))).into_response()
    }
}
