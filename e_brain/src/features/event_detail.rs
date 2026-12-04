//! `GET /events/{id}` — the full record of one memory event.

use axum::Json;
use axum::extract::{Path, State};
use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::SqlitePool;
use uuid::Uuid;

use crate::features::attachments::{self, AttachmentView};
use crate::shared::error::AppError;
use crate::shared::models::MemoryTag;
use crate::shared::state::AppState;

/// Full representation of a memory event, including its source payload.
#[derive(Debug, Serialize)]
pub(crate) struct EventDetail {
    /// Event identifier.
    pub(crate) id: Uuid,
    /// When the event happened.
    pub(crate) occurred_at: DateTime<Utc>,
    /// When the event stopped happening, if it is a range.
    pub(crate) occurred_until: Option<DateTime<Utc>>,
    /// When this service received the event.
    pub(crate) ingested_at: DateTime<Utc>,
    /// Producer of the event.
    pub(crate) source: String,
    /// Identifier of the event inside its producer.
    pub(crate) source_ref: Option<String>,
    /// Short human-readable title.
    pub(crate) title: String,
    /// Original content, stored verbatim.
    pub(crate) raw_content: String,
    /// Free-form user description, or `None` when absent.
    pub(crate) description: Option<String>,
    /// Structured, source-specific data.
    pub(crate) payload: serde_json::Value,
    /// References to entities this event belongs to.
    pub(crate) entity_refs: Vec<String>,
    /// Category of the event, or `None` when it is untagged.
    pub(crate) tag: Option<MemoryTag>,
    /// Files attached to the event, newest last.
    pub(crate) attachments: Vec<AttachmentView>,
}

/// Selected columns of a detail row joined with its tag.
#[derive(Debug, sqlx::FromRow)]
struct DetailRow {
    id: Uuid,
    occurred_at: DateTime<Utc>,
    occurred_until: Option<DateTime<Utc>>,
    ingested_at: DateTime<Utc>,
    source: String,
    source_ref: Option<String>,
    title: String,
    raw_content: String,
    description: Option<String>,
    payload: serde_json::Value,
    entity_refs: String,
    tag_id: Option<String>,
    tag_name: Option<String>,
    tag_color: Option<String>,
    tag_preset: Option<i64>,
}

impl DetailRow {
    /// Parses embedded JSON and joins the optional tag.
    fn into_detail(self) -> Result<EventDetail, AppError> {
        let entity_refs: Vec<String> = serde_json::from_str(&self.entity_refs)?;
        let tag = match (self.tag_id, self.tag_name, self.tag_color, self.tag_preset) {
            (Some(id), Some(name), Some(color), Some(preset)) => Some(MemoryTag {
                id,
                name,
                color,
                preset: preset != 0,
            }),
            _ => None,
        };

        Ok(EventDetail {
            id: self.id,
            occurred_at: self.occurred_at,
            occurred_until: self.occurred_until,
            ingested_at: self.ingested_at,
            source: self.source,
            source_ref: self.source_ref,
            title: self.title,
            raw_content: self.raw_content,
            description: self.description,
            payload: self.payload,
            entity_refs,
            tag,
            attachments: Vec::new(),
        })
    }
}

/// `GET /events/{id}` — the full card of an event.
///
/// # Errors
///
/// Returns [`AppError::NotFound`] when the event does not exist and
/// [`AppError::Database`] when the query fails.
pub(crate) async fn event_detail(
    State(state): State<AppState>,
    Path(event_id): Path<Uuid>,
) -> Result<Json<EventDetail>, AppError> {
    Ok(Json(load_event(&state.db, event_id).await?))
}

/// Loads one event with its tag.
async fn load_event(pool: &SqlitePool, event_id: Uuid) -> Result<EventDetail, AppError> {
    let row: Option<DetailRow> = sqlx::query_as(
        r#"
        SELECT event.id, event.occurred_at, event.occurred_until, event.ingested_at,
               event.source, event.source_ref, event.title, event.raw_content,
               event.description, event.payload, event.entity_refs, event.tag_id,
               tag.name AS tag_name, tag.color AS tag_color, tag.preset AS tag_preset
        FROM memory_events event
        LEFT JOIN memory_tags tag ON tag.id = event.tag_id
        WHERE event.id = ?
        "#,
    )
    .bind(event_id)
    .fetch_optional(pool)
    .await?;

    let row =
        row.ok_or_else(|| AppError::NotFound(format!("memory event {event_id} does not exist")))?;

    let mut detail = row.into_detail()?;
    detail.attachments = attachments::load_for_event(pool, event_id).await?;

    Ok(detail)
}

#[cfg(test)]
mod tests {
    use chrono::TimeZone;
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

    async fn insert_event(
        pool: &SqlitePool,
        tag_id: Option<&str>,
        description: Option<&str>,
    ) -> Uuid {
        let id = Uuid::now_v7();
        sqlx::query(
            "INSERT INTO memory_events (id, occurred_at, occurred_until, ingested_at, source, \
             source_ref, title, raw_content, description, payload, entity_refs, tag_id) \
             VALUES (?, ?, NULL, ?, 'test', 'ref', 'title', 'content', ?, ?, ?, ?)",
        )
        .bind(id)
        .bind(
            Utc.with_ymd_and_hms(2026, 12, 1, 9, 0, 0)
                .single()
                .expect("valid datetime"),
        )
        .bind(Utc::now())
        .bind(description)
        .bind(serde_json::json!({ "schedule": { "kind": "Task" } }))
        .bind("[\"entity:one\"]")
        .bind(tag_id)
        .execute(pool)
        .await
        .expect("event insert succeeds");

        id
    }

    #[tokio::test]
    async fn returns_full_event_with_tag() {
        let pool = test_pool().await;
        let id = insert_event(&pool, Some("event"), None).await;

        let detail = load_event(&pool, id).await.expect("event loads");

        assert_eq!(detail.id, id);
        assert_eq!(detail.title, "title");
        assert_eq!(detail.raw_content, "content");
        assert_eq!(detail.description, None);
        assert_eq!(detail.source, "test");
        assert_eq!(detail.source_ref.as_deref(), Some("ref"));
        assert_eq!(detail.entity_refs, vec!["entity:one".to_owned()]);
        assert_eq!(
            detail
                .payload
                .pointer("/schedule/kind")
                .and_then(|kind| kind.as_str()),
            Some("Task")
        );
        let tag = detail.tag.as_ref().expect("tag is joined");
        assert_eq!(tag.id, "event");
        assert_eq!(tag.color, "#5b8cc7");
    }

    #[tokio::test]
    async fn untagged_event_has_no_tag() {
        let pool = test_pool().await;
        let id = insert_event(&pool, None, None).await;

        let detail = load_event(&pool, id).await.expect("event loads");

        assert!(detail.tag.is_none());
    }

    #[tokio::test]
    async fn returns_description() {
        let pool = test_pool().await;
        let id = insert_event(&pool, None, Some("free text")).await;

        let detail = load_event(&pool, id).await.expect("event loads");

        assert_eq!(detail.description.as_deref(), Some("free text"));
    }

    #[tokio::test]
    async fn missing_event_is_not_found() {
        let pool = test_pool().await;

        let error = load_event(&pool, Uuid::now_v7())
            .await
            .expect_err("missing event is rejected");

        assert!(matches!(error, AppError::NotFound(_)));
    }
}
