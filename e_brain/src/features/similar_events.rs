//! `POST /similar` — semantic parent suggestions for a piece of text.

// The router registers this slice separately; until then the endpoints are
// exercised by tests only, so the non-test build sees these items as unused.
#![allow(dead_code)]

use axum::Json;
use axum::extract::State;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use uuid::Uuid;

use crate::shared::error::AppError;
use crate::shared::similarity::top_similar_ids;
use crate::shared::state::AppState;
use crate::shared::text::snippet;

/// Longest accepted input text, in characters.
const MAX_TEXT_CHARS: usize = 4000;
/// Number of suggestions returned when the request does not ask for a limit.
const DEFAULT_LIMIT: usize = 5;
/// Upper bound accepted by the endpoint.
const MAX_LIMIT: usize = 20;

/// Body of `POST /similar`.
#[derive(Debug, Deserialize)]
pub(crate) struct SimilarRequest {
    /// Text to find semantically similar memory events for.
    pub(crate) text: String,
    /// Event to keep out of the results, typically the one being edited.
    pub(crate) exclude_id: Option<Uuid>,
    /// Maximum number of suggestions.
    pub(crate) limit: Option<usize>,
}

/// One suggested parent event.
#[derive(Debug, Serialize)]
pub(crate) struct SimilarHit {
    /// Memory event identifier.
    pub(crate) id: Uuid,
    /// Short human-readable title.
    pub(crate) title: String,
    /// When the event happened.
    pub(crate) occurred_at: DateTime<Utc>,
    /// Producer of the event.
    pub(crate) source: String,
    /// Truncated original content.
    pub(crate) snippet: String,
    /// Cosine similarity to the request text.
    pub(crate) score: f32,
}

/// Response body of `POST /similar`.
#[derive(Debug, Serialize)]
pub(crate) struct SimilarResponse {
    /// Ranked suggestions, best match first.
    pub(crate) items: Vec<SimilarHit>,
}

/// `POST /similar` — suggests memory events semantically close to the text.
///
/// # Errors
///
/// Returns [`AppError::BadRequest`] for blank text or an out-of-range limit, and
/// [`AppError::Database`] when reading events fails.
pub(crate) async fn similar_events(
    State(state): State<AppState>,
    Json(request): Json<SimilarRequest>,
) -> Result<Json<SimilarResponse>, AppError> {
    let text = prepare_text(&request.text)
        .ok_or_else(|| AppError::BadRequest("text must not be empty".to_owned()))?;
    let limit = validate_limit(request.limit)?;

    let embedding = state.embedder.embed_document(text).await;
    let response = suggest(
        &state.db,
        state.embedder.model_id(),
        embedding,
        request.exclude_id,
        limit,
    )
    .await?;

    Ok(Json(response))
}

/// Ranks stored events against an embedding, degrading to no suggestions when
/// the embedding itself failed.
///
/// # Errors
///
/// Returns [`AppError::Database`] when reading embeddings or events fails.
pub(crate) async fn suggest(
    pool: &SqlitePool,
    model: &str,
    embedding: Result<Vec<f32>, AppError>,
    exclude: Option<Uuid>,
    limit: usize,
) -> Result<SimilarResponse, AppError> {
    let vector = match embedding {
        Ok(vector) => vector,
        Err(error) => {
            tracing::warn!(%error, "embedding failed; returning no similar events");
            return Ok(SimilarResponse { items: Vec::new() });
        }
    };

    let ranked = top_similar_ids(pool, model, &vector, exclude, limit).await?;
    let items = load_similar(pool, &ranked).await?;

    Ok(SimilarResponse { items })
}

/// Selected columns of a suggested memory event.
type EventRow = (Uuid, DateTime<Utc>, String, String, String);

/// Loads event rows for the ranked ids, preserving order and skipping events
/// that were deleted in the meantime.
async fn load_similar(
    pool: &SqlitePool,
    ranked: &[(Uuid, f32)],
) -> Result<Vec<SimilarHit>, AppError> {
    let mut items = Vec::with_capacity(ranked.len());

    for (event_id, score) in ranked {
        let row: Option<EventRow> = sqlx::query_as(
            "SELECT id, occurred_at, source, title, raw_content \
             FROM memory_events WHERE id = ?",
        )
        .bind(event_id)
        .fetch_optional(pool)
        .await?;

        if let Some((id, occurred_at, source, title, raw_content)) = row {
            items.push(SimilarHit {
                id,
                title,
                occurred_at,
                source,
                snippet: snippet(&raw_content),
                score: *score,
            });
        }
    }

    Ok(items)
}

/// Trims input text, rejects blank input, and caps it at [`MAX_TEXT_CHARS`].
fn prepare_text(text: &str) -> Option<String> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return None;
    }

    Some(trimmed.chars().take(MAX_TEXT_CHARS).collect())
}

/// Resolves the requested limit, defaulting and bounding it.
///
/// # Errors
///
/// Returns [`AppError::BadRequest`] when the limit is outside `1..=MAX_LIMIT`.
fn validate_limit(limit: Option<usize>) -> Result<usize, AppError> {
    let limit = limit.unwrap_or(DEFAULT_LIMIT);
    if !(1..=MAX_LIMIT).contains(&limit) {
        return Err(AppError::BadRequest(format!(
            "limit must be between 1 and {MAX_LIMIT}"
        )));
    }

    Ok(limit)
}

#[cfg(test)]
mod tests {
    use chrono::Utc;
    use sqlx::SqlitePool;
    use sqlx::sqlite::SqlitePoolOptions;
    use uuid::Uuid;

    use super::*;
    use crate::db;
    use crate::shared::text::snippet;

    async fn test_pool() -> SqlitePool {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .expect("in-memory sqlite connects");

        db::migrate(&pool).await.expect("migrations apply");
        pool
    }

    async fn insert_event_with_embedding(
        pool: &SqlitePool,
        title: &str,
        raw_content: &str,
        model: &str,
        vector: &[f32],
    ) -> Uuid {
        let id = Uuid::now_v7();
        sqlx::query(
            "INSERT INTO memory_events (id, occurred_at, occurred_until, ingested_at, source, \
             source_ref, title, raw_content, payload, entity_refs) \
             VALUES (?, ?, NULL, ?, 'test', NULL, ?, ?, '{}', '[]')",
        )
        .bind(id)
        .bind(Utc::now())
        .bind(Utc::now())
        .bind(title)
        .bind(raw_content)
        .execute(pool)
        .await
        .expect("event insert succeeds");

        let blob: Vec<u8> = vector
            .iter()
            .flat_map(|component| component.to_le_bytes())
            .collect();
        sqlx::query(
            "INSERT INTO memory_embeddings (memory_event_id, model, vector) VALUES (?, ?, ?)",
        )
        .bind(id)
        .bind(model)
        .bind(blob)
        .execute(pool)
        .await
        .expect("embedding insert succeeds");

        id
    }

    #[test]
    fn prepare_text_trims_and_caps() {
        assert_eq!(prepare_text("  hi  ").as_deref(), Some("hi"));
        assert_eq!(prepare_text("   "), None);
        let long = "x".repeat(MAX_TEXT_CHARS + 10);
        assert_eq!(prepare_text(&long).unwrap().chars().count(), MAX_TEXT_CHARS);
    }

    #[test]
    fn limit_defaults_and_bounds() {
        assert_eq!(validate_limit(None).unwrap(), DEFAULT_LIMIT);
        assert!(validate_limit(Some(0)).is_err());
        assert!(validate_limit(Some(MAX_LIMIT + 1)).is_err());
        assert_eq!(validate_limit(Some(3)).unwrap(), 3);
    }

    #[tokio::test]
    async fn suggest_returns_empty_items_on_embedding_error() {
        let pool = test_pool().await;
        insert_event_with_embedding(&pool, "a", "first", "m", &[1.0, 0.0]).await;

        let out = suggest(&pool, "m", Err(AppError::EmptyEmbedding), None, 5)
            .await
            .unwrap();

        assert!(out.items.is_empty());
    }

    #[tokio::test]
    async fn suggest_ranks_when_embedding_is_ok() {
        let pool = test_pool().await;
        let a_content = "x".repeat(400);
        let a = insert_event_with_embedding(&pool, "a", &a_content, "m", &[1.0, 0.0]).await;
        let b = insert_event_with_embedding(&pool, "b", "second", "m", &[0.9, 0.1]).await;

        let out = suggest(&pool, "m", Ok(vec![1.0, 0.0]), None, 2)
            .await
            .unwrap();

        assert_eq!(out.items[0].id, a);
        assert_eq!(out.items[1].id, b);
        assert_eq!(out.items[0].snippet, snippet(&a_content));
    }
}
