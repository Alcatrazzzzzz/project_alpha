//! `GET /health` — liveness, database readiness, and Kafka connection state.

use std::sync::atomic::Ordering;

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use serde::Serialize;

use crate::shared::state::AppState;

/// Health-check response body.
#[derive(Debug, Serialize)]
pub(crate) struct HealthResponse {
    /// Overall service status.
    pub(crate) status: &'static str,
    /// Database status.
    pub(crate) database: &'static str,
    /// Loaded embedding model.
    pub(crate) embedding_model: String,
    /// Kafka consumer status.
    pub(crate) kafka: &'static str,
    /// Attachment storage status.
    pub(crate) storage: &'static str,
}

/// `GET /health` — reports database and Kafka availability.
pub(crate) async fn health(State(state): State<AppState>) -> (StatusCode, Json<HealthResponse>) {
    let database_available = sqlx::query("SELECT 1").execute(&state.db).await.is_ok();
    let kafka = if state.kafka_connected.load(Ordering::Relaxed) {
        "connected"
    } else {
        "error"
    };
    let storage = if state.storage.is_some() {
        "ok"
    } else {
        "disabled"
    };

    let (status_code, status, database) = if database_available {
        (StatusCode::OK, "ok", "ok")
    } else {
        tracing::error!("health check failed: database is unavailable");
        (StatusCode::SERVICE_UNAVAILABLE, "degraded", "unavailable")
    };

    (
        status_code,
        Json(HealthResponse {
            status,
            database,
            embedding_model: state.embedder.model_id().to_owned(),
            kafka,
            storage,
        }),
    )
}
