//! `PATCH /events/{id}/description` — stores the user-authored description.

use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use serde::Deserialize;
use sqlx::SqlitePool;
use uuid::Uuid;

use crate::shared::error::AppError;
use crate::shared::indexing::refresh_embedding;
use crate::shared::state::AppState;

/// Request body for changing an event's description.
#[derive(Debug, Deserialize)]
pub(crate) struct SetDescriptionRequest {
    /// New description; `null` or a blank string clears it.
    #[serde(default)]
    pub(crate) description: Option<String>,
}

/// Text of the event needed to refresh its derived embedding.
#[derive(Debug)]
struct EventText {
    title: String,
    raw_content: String,
}

/// `PATCH /events/{id}/description` — sets or clears the event's description.
///
/// # Errors
///
/// Returns [`AppError::NotFound`] when the event does not exist and
/// [`AppError::Database`] when the update fails. An embedding failure is logged
/// but does not fail the request.
pub(crate) async fn set_event_description(
    State(state): State<AppState>,
    Path(event_id): Path<Uuid>,
    Json(request): Json<SetDescriptionRequest>,
) -> Result<StatusCode, AppError> {
    let description = normalize_description(request.description);
    let event = store_description(&state.db, event_id, description.as_deref()).await?;
    refresh_embedding(
        &state.db,
        &state.embedder,
        event_id,
        &event.title,
        &event.raw_content,
        description.as_deref(),
    )
    .await;

    Ok(StatusCode::NO_CONTENT)
}

/// Trims the description and treats a blank one as absent.
fn normalize_description(raw: Option<String>) -> Option<String> {
    raw.map(|text| text.trim().to_owned())
        .filter(|text| !text.is_empty())
}

/// Updates the column and rebuilds the event's FTS row in one transaction.
async fn store_description(
    pool: &SqlitePool,
    event_id: Uuid,
    description: Option<&str>,
) -> Result<EventText, AppError> {
    let mut transaction = pool.begin().await?;
    let row: Option<(String, String, String)> =
        sqlx::query_as("SELECT title, raw_content, entity_refs FROM memory_events WHERE id = ?")
            .bind(event_id)
            .fetch_optional(&mut *transaction)
            .await?;
    let Some((title, raw_content, entity_refs_json)) = row else {
        return Err(AppError::NotFound(format!(
            "memory event {event_id} does not exist"
        )));
    };

    sqlx::query("UPDATE memory_events SET description = ? WHERE id = ?")
        .bind(description)
        .bind(event_id)
        .execute(&mut *transaction)
        .await?;

    let entity_refs: Vec<String> = serde_json::from_str(&entity_refs_json)?;
    let event_id_text = event_id.hyphenated().to_string();
    sqlx::query("DELETE FROM memory_events_fts WHERE event_id = ?")
        .bind(event_id_text.as_str())
        .execute(&mut *transaction)
        .await?;
    sqlx::query(
        "INSERT INTO memory_events_fts (event_id, title, raw_content, entity_refs, description) \
         VALUES (?, ?, ?, ?, ?)",
    )
    .bind(event_id_text.as_str())
    .bind(title.as_str())
    .bind(raw_content.as_str())
    .bind(entity_refs.join(" "))
    .bind(description.unwrap_or(""))
    .execute(&mut *transaction)
    .await?;

    transaction.commit().await?;

    Ok(EventText { title, raw_content })
}

#[cfg(test)]
mod tests {
    use chrono::Utc;
    use sqlx::sqlite::SqlitePoolOptions;

    use super::*;
    use crate::db;

    async fn test_pool() -> SqlitePool {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .expect("in-memory sqlite connects");

        db::migrate(&pool).await.expect("migrations apply");
        pool
    }

    async fn insert_event(pool: &SqlitePool) -> Uuid {
        let id = Uuid::now_v7();
        sqlx::query(
            "INSERT INTO memory_events (id, occurred_at, occurred_until, ingested_at, source, \
             source_ref, title, raw_content, payload, entity_refs) \
             VALUES (?, ?, NULL, ?, 'test', NULL, 'title', 'content', '{}', '[\"entity:one\"]')",
        )
        .bind(id)
        .bind(Utc::now())
        .bind(Utc::now())
        .execute(pool)
        .await
        .expect("event insert succeeds");

        sqlx::query(
            "INSERT INTO memory_events_fts (event_id, title, raw_content, entity_refs, description) \
             VALUES (?, 'title', 'content', 'entity:one', '')",
        )
        .bind(id.hyphenated().to_string())
        .execute(pool)
        .await
        .expect("fts insert succeeds");

        id
    }

    async fn description_of(pool: &SqlitePool, event_id: Uuid) -> Option<String> {
        sqlx::query_scalar("SELECT description FROM memory_events WHERE id = ?")
            .bind(event_id)
            .fetch_one(pool)
            .await
            .expect("description lookup succeeds")
    }

    async fn fts_hits(pool: &SqlitePool, term: &str) -> i64 {
        sqlx::query_scalar("SELECT COUNT(*) FROM memory_events_fts WHERE memory_events_fts MATCH ?")
            .bind(format!("\"{term}\""))
            .fetch_one(pool)
            .await
            .expect("fts count succeeds")
    }

    #[tokio::test]
    async fn sets_reindexes_and_clears_description() {
        let pool = test_pool().await;
        let event_id = insert_event(&pool).await;

        store_description(&pool, event_id, Some("hidden detail"))
            .await
            .expect("description is set");
        assert_eq!(
            description_of(&pool, event_id).await.as_deref(),
            Some("hidden detail")
        );
        assert_eq!(fts_hits(&pool, "detail").await, 1);

        store_description(&pool, event_id, None)
            .await
            .expect("description is cleared");
        assert_eq!(description_of(&pool, event_id).await, None);
        assert_eq!(fts_hits(&pool, "detail").await, 0);
        assert_eq!(fts_hits(&pool, "title").await, 1);
    }

    #[tokio::test]
    async fn normalizes_blank_description() {
        assert_eq!(
            normalize_description(Some("  text  ".to_owned())),
            Some("text".to_owned())
        );
        assert_eq!(normalize_description(Some("   ".to_owned())), None);
        assert_eq!(normalize_description(None), None);
    }

    #[tokio::test]
    async fn rejects_missing_event() {
        let pool = test_pool().await;

        let error = store_description(&pool, Uuid::now_v7(), Some("text"))
            .await
            .expect_err("missing event is rejected");

        assert!(matches!(error, AppError::NotFound(_)));
    }
}
