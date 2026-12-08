//! e_brain — the local memory service for LifeScheduler.

mod config;
mod db;
mod features;
mod kafka;
mod shared;

use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::AtomicBool;

use axum::Router;
use axum::routing::{delete, get, patch, post};
use tower_http::services::{ServeDir, ServeFile};
use tracing_subscriber::EnvFilter;

use crate::config::Config;
use crate::features::{
    attachments, capture_clip, capture_event, event_detail, event_graph, get_clip, graph, health,
    link_events, link_preview, search_memory, set_event_description, set_event_tag, similar_events,
    tags,
};
use crate::kafka::consumer::run_consumer;
use crate::kafka::producer::build_producer;
use crate::shared::embedding::Embedder;
use crate::shared::error::AppError;
use crate::shared::link_fetch::LinkFetcher;
use crate::shared::state::AppState;
use crate::shared::storage::{ObjectStorage, S3Storage};

/// Builds the HTTP router with all feature slices.
///
/// When `web_dist` is present, unmatched routes fall back to the built web UI,
/// so `/` and client-side paths serve `index.html` while API routes keep priority.
fn build_router(state: AppState, web_dist: Option<&Path>) -> Router {
    let router = Router::new()
        .route("/health", get(health::health))
        .route("/search", get(search_memory::search_memory))
        .route("/similar", post(similar_events::similar_events))
        .route("/tags", get(tags::list_tags).post(tags::create_tag))
        .route(
            "/clips",
            get(get_clip::get_clip).post(capture_clip::capture_clip),
        )
        .route("/graph", get(graph::graph))
        .route("/events", post(capture_event::capture_event))
        .route("/events/{id}", get(event_detail::event_detail))
        .route("/events/{id}/children", post(link_events::link_children))
        .route("/events/{id}/graph", get(event_graph::event_graph))
        .route("/links/preview", post(link_preview::preview_link))
        .route("/links/file", get(link_preview::preview_file))
        .route(
            "/events/{id}/links/import",
            post(link_preview::import_links),
        )
        .route("/events/{id}/tag", patch(set_event_tag::set_event_tag))
        .route(
            "/events/{id}/description",
            patch(set_event_description::set_event_description),
        )
        .route(
            "/events/{id}/attachments",
            post(attachments::create_attachment),
        )
        .route(
            "/events/{id}/attachments/{attachment_id}/confirm",
            post(attachments::confirm_attachment),
        )
        .route(
            "/events/{id}/attachments/{attachment_id}/url",
            get(attachments::attachment_url),
        )
        .route(
            "/events/{id}/attachments/{attachment_id}",
            delete(attachments::delete_attachment),
        )
        .with_state(state);

    match web_dist {
        Some(dist) => {
            let index = ServeFile::new(dist.join("index.html"));
            router
                // Hashed assets are strict: a missing file must stay a 404.
                .nest_service("/assets", ServeDir::new(dist.join("assets")))
                // Other paths serve files, falling back to the SPA entry point.
                .fallback_service(ServeDir::new(dist).fallback(index))
        }
        None => router,
    }
}

/// Resolves when the process receives Ctrl+C.
async fn shutdown_signal() {
    match tokio::signal::ctrl_c().await {
        Ok(()) => tracing::info!("shutdown signal received"),
        Err(error) => tracing::error!(%error, "failed to listen for shutdown signal"),
    }
}

/// Starts the service: configuration, database, embedding model, then HTTP.
///
/// # Errors
///
/// Returns an error if configuration is invalid, the database cannot be opened or
/// migrated, the embedding model cannot be loaded, or the server fails.
#[tokio::main]
async fn main() -> Result<(), AppError> {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .init();

    let config = Config::from_env()?;
    tracing::info!(
        database_url = %config.database_url,
        embedding_model = %config.embedding_model_id,
        bind_addr = %config.bind_addr,
        kafka_brokers = %config.kafka.brokers,
        kafka_topic = %config.kafka.topic,
        kafka_sync_topic = %config.kafka.sync_topic,
        "starting e_brain"
    );

    let pool = db::connect(&config).await?;
    db::migrate(&pool).await?;

    tracing::info!("loading embedding model (the first run downloads it)");
    let embedder = Embedder::load(config.embedding_model, config.embedding_model_id).await?;

    let ack_producer = build_producer(&config.kafka.brokers)?;
    let storage: Option<Arc<dyn ObjectStorage>> = match &config.storage {
        Some(storage_config) => {
            tracing::info!(bucket = %storage_config.bucket, "attachment storage enabled");
            Some(Arc::new(S3Storage::new(storage_config).await?))
        }
        None => {
            tracing::warn!("S3 is not configured; attachment endpoints are disabled");
            None
        }
    };
    let link_fetcher = Arc::new(LinkFetcher::new(config.link_fetch.max_concurrency)?);
    let state = AppState {
        db: pool,
        embedder,
        kafka_connected: Arc::new(AtomicBool::new(false)),
        ack_producer,
        ack_topic: config.kafka.sync_topic.clone(),
        storage,
        link_fetcher,
    };

    let consumer_state = state.clone();
    let consumer_config = config.kafka.clone();
    tokio::spawn(async move {
        run_consumer(consumer_state, consumer_config).await;
    });

    let web_dist = if config.web_dist_dir.join("index.html").is_file() {
        tracing::info!(path = %config.web_dist_dir.display(), "serving web UI");
        Some(config.web_dist_dir.clone())
    } else {
        tracing::warn!(
            path = %config.web_dist_dir.display(),
            "web UI bundle not found; API-only mode (build it with `npm run build`)"
        );
        None
    };

    let app = build_router(state, web_dist.as_deref());

    let listener = tokio::net::TcpListener::bind(config.bind_addr).await?;
    tracing::info!(addr = %config.bind_addr, "listening");

    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await?;

    Ok(())
}
