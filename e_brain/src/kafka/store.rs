//! Durable operations for schedule events received from Kafka.

use chrono::Utc;
use serde::Serialize;
use sqlx::SqlitePool;
use uuid::Uuid;

use crate::kafka::schedule_event::{ScheduleEventMessage, ScheduleSnapshot, ScheduleStatus};
use crate::shared::error::AppError;

/// Result of applying one schedule event.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum ApplyOutcome {
    /// A new memory event was inserted.
    Inserted,
    /// An existing memory event was updated.
    Updated,
    /// A repeated event carried no content changes.
    Unchanged,
    /// The memory event was deleted.
    Deleted,
    /// The delete was ignored because the event is a historical fact.
    KeptHistorical,
    /// The delete targeted an event that is not stored locally.
    Missing,
}

/// Result of an upsert, including whether derived data must be refreshed.
#[derive(Debug, Clone)]
pub(crate) struct UpsertResult {
    /// Identifier of the stored memory event.
    pub(crate) event_id: Uuid,
    /// What happened to the row.
    pub(crate) outcome: ApplyOutcome,
    /// Whether the title or raw content changed, making the embedding stale.
    pub(crate) content_changed: bool,
}

/// Inserts or updates a memory event and its lexical index row.
///
/// # Errors
///
/// Returns [`AppError::Database`] when the transaction fails and
/// [`AppError::Serialization`] when entity references cannot be serialized.
pub(crate) async fn upsert_event(
    pool: &SqlitePool,
    message: &ScheduleEventMessage,
    payload: &serde_json::Value,
) -> Result<UpsertResult, AppError> {
    let entity_refs = vec![format!("schedule:{}", message.source_ref)];
    let entity_refs_json = serde_json::to_string(&entity_refs)?;
    let fts_entity_refs = entity_refs.join(" ");
    let preset_tag_id = preset_tag_id(payload);

    let mut transaction = pool.begin().await?;
    let existing: Option<(Uuid, String, String)> = sqlx::query_as(
        "SELECT id, title, raw_content FROM memory_events \
         WHERE source = ? AND source_ref = ? LIMIT 1",
    )
    .bind(message.source.as_str())
    .bind(message.source_ref.as_str())
    .fetch_optional(&mut *transaction)
    .await?;

    let (event_id, outcome, content_changed) = match existing {
        Some((id, old_title, old_raw_content)) => {
            sqlx::query(
                "UPDATE memory_events SET occurred_at = ?, occurred_until = ?, title = ?, \
                 raw_content = ?, payload = ?, entity_refs = ? WHERE id = ?",
            )
            .bind(message.schedule.occurred_at)
            .bind(message.schedule.occurred_until)
            .bind(message.schedule.title.as_str())
            .bind(message.raw_content.as_str())
            .bind(payload)
            .bind(entity_refs_json.as_str())
            .bind(id)
            .execute(&mut *transaction)
            .await?;

            let changed =
                old_title != message.schedule.title || old_raw_content != message.raw_content;
            let outcome = if changed {
                ApplyOutcome::Updated
            } else {
                ApplyOutcome::Unchanged
            };

            (id, outcome, changed)
        }
        None => {
            let id = Uuid::now_v7();
            sqlx::query(
                "INSERT INTO memory_events (id, occurred_at, occurred_until, ingested_at, source, \
                 source_ref, title, raw_content, payload, entity_refs, tag_id) \
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(id)
            .bind(message.schedule.occurred_at)
            .bind(message.schedule.occurred_until)
            .bind(Utc::now())
            .bind(message.source.as_str())
            .bind(message.source_ref.as_str())
            .bind(message.schedule.title.as_str())
            .bind(message.raw_content.as_str())
            .bind(payload)
            .bind(entity_refs_json.as_str())
            .bind(preset_tag_id)
            .execute(&mut *transaction)
            .await?;

            (id, ApplyOutcome::Inserted, true)
        }
    };

    let event_id_text = event_id.hyphenated().to_string();
    sqlx::query("DELETE FROM memory_events_fts WHERE event_id = ?")
        .bind(event_id_text.as_str())
        .execute(&mut *transaction)
        .await?;
    sqlx::query(
        "INSERT INTO memory_events_fts (event_id, title, raw_content, entity_refs) \
         VALUES (?, ?, ?, ?)",
    )
    .bind(event_id_text.as_str())
    .bind(message.schedule.title.as_str())
    .bind(message.raw_content.as_str())
    .bind(fts_entity_refs.as_str())
    .execute(&mut *transaction)
    .await?;

    transaction.commit().await?;

    Ok(UpsertResult {
        event_id,
        outcome,
        content_changed,
    })
}

/// Deletes a memory event unless it is a historical fact.
///
/// # Errors
///
/// Returns [`AppError::Database`] when the transaction fails.
pub(crate) async fn delete_event(
    pool: &SqlitePool,
    message: &ScheduleEventMessage,
) -> Result<ApplyOutcome, AppError> {
    if is_historical(&message.schedule) {
        tracing::info!(
            source_ref = %message.source_ref,
            "keeping historical memory event after delete"
        );
        return Ok(ApplyOutcome::KeptHistorical);
    }

    let mut transaction = pool.begin().await?;
    let existing: Option<(Uuid,)> =
        sqlx::query_as("SELECT id FROM memory_events WHERE source = ? AND source_ref = ? LIMIT 1")
            .bind(message.source.as_str())
            .bind(message.source_ref.as_str())
            .fetch_optional(&mut *transaction)
            .await?;

    let Some((event_id,)) = existing else {
        transaction.commit().await?;
        return Ok(ApplyOutcome::Missing);
    };

    sqlx::query("DELETE FROM memory_events WHERE id = ?")
        .bind(event_id)
        .execute(&mut *transaction)
        .await?;
    sqlx::query("DELETE FROM memory_events_fts WHERE event_id = ?")
        .bind(event_id.hyphenated().to_string())
        .execute(&mut *transaction)
        .await?;

    transaction.commit().await?;
    Ok(ApplyOutcome::Deleted)
}

/// Whether the event must survive deletion in the memory service.
fn is_historical(schedule: &ScheduleSnapshot) -> bool {
    schedule.status == ScheduleStatus::Archived || schedule.completed_at.is_some()
}

/// Maps the scheduler's `kind` to a seeded preset tag.
///
/// The tag is only assigned when the event is first inserted, so a tag chosen
/// by the user survives later scheduler updates.
fn preset_tag_id(payload: &serde_json::Value) -> Option<&'static str> {
    let kind = payload.get("schedule")?.get("kind")?.as_str()?;
    match kind.to_ascii_lowercase().as_str() {
        "task" => Some("task"),
        "event" => Some("event"),
        "habit" => Some("habit"),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use chrono::{TimeZone, Utc};
    use sqlx::sqlite::SqlitePoolOptions;

    use super::*;
    use crate::db;
    use crate::kafka::schedule_event::{ScheduleEventType, ScheduleSnapshot};

    async fn test_pool() -> SqlitePool {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .expect("in-memory sqlite connects");

        db::migrate(&pool).await.expect("migrations apply");
        pool
    }

    fn message(event_type: ScheduleEventType, status: ScheduleStatus) -> ScheduleEventMessage {
        let occurred_at = Utc
            .with_ymd_and_hms(2026, 12, 1, 7, 0, 0)
            .single()
            .expect("valid datetime");
        let id = Uuid::now_v7();

        ScheduleEventMessage {
            event_id: Uuid::now_v7(),
            event_type,
            published_at: Utc::now(),
            source: "life_scheduler.schedule".to_owned(),
            source_ref: id.to_string(),
            raw_content: "Kafka E2E\n2026-12-01 10:00-11:00".to_owned(),
            schedule: ScheduleSnapshot {
                id,
                title: "Kafka E2E".to_owned(),
                status,
                occurred_at,
                occurred_until: None,
                completed_at: None,
            },
        }
    }

    async fn row_count(pool: &SqlitePool) -> i64 {
        sqlx::query_scalar("SELECT COUNT(*) FROM memory_events")
            .fetch_one(pool)
            .await
            .expect("count query succeeds")
    }

    #[tokio::test]
    async fn assigns_preset_tag_on_insert_and_keeps_user_tag_on_update() {
        let pool = test_pool().await;
        let event = message(ScheduleEventType::Created, ScheduleStatus::Active);
        let payload = serde_json::json!({ "schedule": { "kind": "Task" } });

        let inserted = upsert_event(&pool, &event, &payload)
            .await
            .expect("insert succeeds");
        let tag: Option<String> =
            sqlx::query_scalar("SELECT tag_id FROM memory_events WHERE id = ?")
                .bind(inserted.event_id)
                .fetch_one(&pool)
                .await
                .expect("tag query succeeds");
        assert_eq!(tag.as_deref(), Some("task"));

        sqlx::query("UPDATE memory_events SET tag_id = 'habit' WHERE id = ?")
            .bind(inserted.event_id)
            .execute(&pool)
            .await
            .expect("user tag update succeeds");

        upsert_event(
            &pool,
            &event,
            &serde_json::json!({ "schedule": { "kind": "Event" } }),
        )
        .await
        .expect("second upsert succeeds");

        let tag: Option<String> =
            sqlx::query_scalar("SELECT tag_id FROM memory_events WHERE id = ?")
                .bind(inserted.event_id)
                .fetch_one(&pool)
                .await
                .expect("tag query succeeds");
        assert_eq!(tag.as_deref(), Some("habit"));
    }

    #[test]
    fn maps_kind_to_preset_tag() {
        assert_eq!(
            preset_tag_id(&serde_json::json!({ "schedule": { "kind": "Habit" } })),
            Some("habit")
        );
        assert_eq!(
            preset_tag_id(&serde_json::json!({ "schedule": { "kind": "task" } })),
            Some("task")
        );
        assert_eq!(
            preset_tag_id(&serde_json::json!({ "schedule": { "kind": "Note" } })),
            None
        );
        assert_eq!(preset_tag_id(&serde_json::json!({})), None);
    }

    #[tokio::test]
    async fn upsert_is_idempotent_by_source_and_ref() {
        let pool = test_pool().await;
        let event = message(ScheduleEventType::Created, ScheduleStatus::Active);
        let payload = serde_json::json!({ "eventType": "created" });

        let first = upsert_event(&pool, &event, &payload)
            .await
            .expect("first upsert succeeds");
        let second = upsert_event(&pool, &event, &payload)
            .await
            .expect("second upsert succeeds");

        assert_eq!(first.outcome, ApplyOutcome::Inserted);
        assert_eq!(second.outcome, ApplyOutcome::Unchanged);
        assert_eq!(first.event_id, second.event_id);
        assert_eq!(row_count(&pool).await, 1);

        let fts_rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM memory_events_fts")
            .fetch_one(&pool)
            .await
            .expect("fts count succeeds");
        assert_eq!(fts_rows, 1);
    }

    #[tokio::test]
    async fn delete_removes_active_event() {
        let pool = test_pool().await;
        let event = message(ScheduleEventType::Created, ScheduleStatus::Active);
        let payload = serde_json::json!({});
        upsert_event(&pool, &event, &payload)
            .await
            .expect("upsert succeeds");

        let outcome = delete_event(&pool, &event).await.expect("delete succeeds");

        assert_eq!(outcome, ApplyOutcome::Deleted);
        assert_eq!(row_count(&pool).await, 0);
    }

    #[tokio::test]
    async fn delete_keeps_completed_task() {
        let pool = test_pool().await;
        let mut event = message(ScheduleEventType::Completed, ScheduleStatus::Archived);
        event.schedule.completed_at = Some(Utc::now());
        let payload = serde_json::json!({});
        upsert_event(&pool, &event, &payload)
            .await
            .expect("upsert succeeds");

        let outcome = delete_event(&pool, &event).await.expect("delete succeeds");

        assert_eq!(outcome, ApplyOutcome::KeptHistorical);
        assert_eq!(row_count(&pool).await, 1);
    }

    #[tokio::test]
    async fn delete_keeps_archived_event_without_completion() {
        let pool = test_pool().await;
        let event = message(ScheduleEventType::Updated, ScheduleStatus::Archived);
        let payload = serde_json::json!({});
        upsert_event(&pool, &event, &payload)
            .await
            .expect("upsert succeeds");

        let outcome = delete_event(&pool, &event).await.expect("delete succeeds");

        assert_eq!(outcome, ApplyOutcome::KeptHistorical);
        assert_eq!(row_count(&pool).await, 1);
    }
}
