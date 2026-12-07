//! Application state shared by HTTP handlers.

use std::sync::Arc;
use std::sync::atomic::AtomicBool;

use rdkafka::producer::FutureProducer;
use sqlx::SqlitePool;

use crate::shared::embedding::Embedder;
use crate::shared::link_fetch::LinkFetcher;
use crate::shared::storage::ObjectStorage;

/// Handlers receive this through `axum::extract::State`.
#[derive(Clone)]
pub(crate) struct AppState {
    /// SQLite connection pool.
    pub(crate) db: SqlitePool,
    /// Embedding model, loaded once at startup.
    pub(crate) embedder: Embedder,
    /// Whether the Kafka consumer currently has a working connection.
    pub(crate) kafka_connected: Arc<AtomicBool>,
    /// Producer used to confirm stored schedule events back to the scheduler.
    pub(crate) ack_producer: FutureProducer,
    /// Topic acknowledgements are published to.
    pub(crate) ack_topic: String,
    /// Attachment storage; `None` disables attachment endpoints.
    pub(crate) storage: Option<Arc<dyn ObjectStorage>>,
    /// SSRF-safe client used by the link preview feature.
    pub(crate) link_fetcher: Arc<LinkFetcher>,
}

// Axum requires state to be `Send + Sync + 'static`; fail at compile time if that regresses.
const _: () = {
    const fn assert_send_sync<T: Send + Sync>() {}
    assert_send_sync::<AppState>();
};
