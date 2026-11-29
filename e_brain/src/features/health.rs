//! `GET /health` — liveness and database readiness.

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
}

/// `GET /health` — reports whether the database is reachable.
pub(crate) async fn health(State(state): State<AppState>) -> (StatusCode, Json<HealthResponse>) {
    let database_available = sqlx::query("SELECT 1").execute(&state.db).await.is_ok();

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
        }),
    )
}
