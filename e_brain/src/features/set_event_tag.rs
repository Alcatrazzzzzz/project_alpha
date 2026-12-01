//! `PATCH /events/{id}/tag` — assigns or clears the tag of an existing event.

use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use serde::Deserialize;
use sqlx::SqlitePool;
use uuid::Uuid;

use crate::shared::error::AppError;
use crate::shared::state::AppState;

/// Request body for changing an event's tag.
#[derive(Debug, Deserialize)]
pub(crate) struct SetTagRequest {
    /// Tag to assign; `null` clears the tag.
    #[serde(default)]
    pub(crate) tag_id: Option<String>,
}

/// `PATCH /events/{id}/tag` — sets or clears the event's tag.
///
/// # Errors
///
/// Returns [`AppError::NotFound`] when the event does not exist,
/// [`AppError::BadRequest`] for an empty or unknown tag, and
/// [`AppError::Database`] when the update fails.
pub(crate) async fn set_event_tag(
    State(state): State<AppState>,
    Path(event_id): Path<Uuid>,
    Json(request): Json<SetTagRequest>,
) -> Result<StatusCode, AppError> {
    assign_tag(&state.db, event_id, request.tag_id).await?;

    Ok(StatusCode::NO_CONTENT)
}

/// Validates and applies a tag change.
async fn assign_tag(
    pool: &SqlitePool,
    event_id: Uuid,
    raw_tag_id: Option<String>,
) -> Result<(), AppError> {
    let event_exists: i64 =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM memory_events WHERE id = ?)")
            .bind(event_id)
            .fetch_one(pool)
            .await?;
    if event_exists == 0 {
        return Err(AppError::NotFound(format!(
            "memory event {event_id} does not exist"
        )));
    }

    let tag_id = match raw_tag_id {
        Some(raw) => {
            let id = raw.trim();
            if id.is_empty() {
                return Err(AppError::BadRequest("tag_id must not be empty".to_owned()));
            }
            ensure_tag_exists(pool, id).await?;
            Some(id.to_owned())
        }
        None => None,
    };

    sqlx::query("UPDATE memory_events SET tag_id = ? WHERE id = ?")
        .bind(tag_id.as_deref())
        .bind(event_id)
        .execute(pool)
        .await?;

    Ok(())
}

/// Ensures a tag exists, returning [`AppError::BadRequest`] otherwise.
async fn ensure_tag_exists(pool: &SqlitePool, tag_id: &str) -> Result<(), AppError> {
    let exists: i64 = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM memory_tags WHERE id = ?)")
        .bind(tag_id)
        .fetch_one(pool)
        .await?;
    if exists == 0 {
        return Err(AppError::BadRequest(format!(
            "tag `{tag_id}` does not exist"
        )));
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use chrono::Utc;
    use sqlx::SqlitePool;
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
             VALUES (?, ?, NULL, ?, 'test', NULL, 'title', 'content', '{}', '[]')",
        )
        .bind(id)
        .bind(Utc::now())
        .bind(Utc::now())
        .execute(pool)
        .await
        .expect("event insert succeeds");

        id
    }

    async fn tag_of(pool: &SqlitePool, event_id: Uuid) -> Option<String> {
        sqlx::query_scalar("SELECT tag_id FROM memory_events WHERE id = ?")
            .bind(event_id)
            .fetch_one(pool)
            .await
            .expect("tag lookup succeeds")
    }

    #[tokio::test]
    async fn sets_and_clears_tag() {
        let pool = test_pool().await;
        let event_id = insert_event(&pool).await;

        assign_tag(&pool, event_id, Some("habit".to_owned()))
            .await
            .expect("tag is set");
        assert_eq!(tag_of(&pool, event_id).await.as_deref(), Some("habit"));

        assign_tag(&pool, event_id, None)
            .await
            .expect("tag is cleared");
        assert_eq!(tag_of(&pool, event_id).await, None);
    }

    #[tokio::test]
    async fn rejects_missing_event() {
        let pool = test_pool().await;

        let error = assign_tag(&pool, Uuid::now_v7(), Some("task".to_owned()))
            .await
            .expect_err("missing event is rejected");

        assert!(matches!(error, AppError::NotFound(_)));
    }

    #[tokio::test]
    async fn rejects_unknown_and_empty_tag() {
        let pool = test_pool().await;
        let event_id = insert_event(&pool).await;

        let unknown = assign_tag(&pool, event_id, Some("missing".to_owned()))
            .await
            .expect_err("unknown tag is rejected");
        let empty = assign_tag(&pool, event_id, Some("   ".to_owned()))
            .await
            .expect_err("empty tag is rejected");

        assert!(matches!(unknown, AppError::BadRequest(_)));
        assert!(matches!(empty, AppError::BadRequest(_)));
    }
}
