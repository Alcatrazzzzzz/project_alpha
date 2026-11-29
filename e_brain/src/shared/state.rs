//! Application state shared by HTTP handlers.

use sqlx::SqlitePool;

use crate::shared::embedding::Embedder;

/// Handlers receive this through `axum::extract::State`.
#[derive(Clone)]
pub(crate) struct AppState {
    /// SQLite connection pool.
    pub(crate) db: SqlitePool,
    /// Embedding model, loaded once at startup.
    pub(crate) embedder: Embedder,
}

// Axum requires state to be `Send + Sync + 'static`; fail at compile time if that regresses.
const _: () = {
    const fn assert_send_sync<T: Send + Sync>() {}
    assert_send_sync::<AppState>();
};
