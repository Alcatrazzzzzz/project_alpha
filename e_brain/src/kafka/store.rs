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
    /// User-authored description already stored for the event, if any.
    pub(crate) description: Option<String>,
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
    let existing: Option<(Uuid, String, String, Option<String>)> = sqlx::query_as(
        "SELECT id, title, raw_content, description FROM memory_events \
         WHERE source = ? AND source_ref = ? LIMIT 1",
    )
    .bind(message.source.as_str())
    .bind(message.source_ref.as_str())
    .fetch_optional(&mut *transaction)
    .await?;

    let (event_id, outcome, content_changed, description) = match existing {
        Some((id, old_title, old_raw_content, description)) => {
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

            (id, outcome, changed, description)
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

            (id, ApplyOutcome::Inserted, true, None)
        }
    };

    sync_scheduler_attachments(&mut transaction, event_id, message).await?;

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
    .bind(message.schedule.title.as_str())
    .bind(message.raw_content.as_str())
    .bind(fts_entity_refs.as_str())
    .bind(description.as_deref().unwrap_or(""))
    .execute(&mut *transaction)
    .await?;

    transaction.commit().await?;

    Ok(UpsertResult {
        event_id,
        outcome,
        content_changed,
        description,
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
        let existing: Option<(Uuid,)> = sqlx::query_as(
            "SELECT id FROM memory_events WHERE source = ? AND source_ref = ? LIMIT 1",
        )
        .bind(message.source.as_str())
        .bind(message.source_ref.as_str())
        .fetch_optional(pool)
        .await?;

        if let Some((event_id,)) = existing {
            // The scheduler deletes the objects with the entry; mirrored metadata is stale.
            sqlx::query(
                "DELETE FROM memory_attachments WHERE memory_event_id = ? AND owner = 'scheduler'",
            )
            .bind(event_id)
            .execute(pool)
            .await?;
        }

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

/// Replaces scheduler-owned attachments with the snapshot, if the producer sent them.
///
/// `None` means an older producer omitted the field; existing mirror rows stay intact.
async fn sync_scheduler_attachments(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    event_id: Uuid,
    message: &ScheduleEventMessage,
) -> Result<(), AppError> {
    let Some(attachments) = &message.schedule.attachments else {
        return Ok(());
    };

    sqlx::query("DELETE FROM memory_attachments WHERE memory_event_id = ? AND owner = 'scheduler'")
        .bind(event_id)
        .execute(&mut **transaction)
        .await?;

    let schedule_id = message.schedule.id.simple().to_string();
    for attachment in attachments {
        let storage_key = format!("schedules/{schedule_id}/{}", attachment.id.simple());
        sqlx::query(
            "INSERT INTO memory_attachments (id, memory_event_id, file_name, content_type, \
             size_bytes, storage_key, owner, status, created_at) \
             VALUES (?, ?, ?, ?, ?, ?, 'scheduler', 'ready', ?) \
             ON CONFLICT(id) DO UPDATE SET memory_event_id = excluded.memory_event_id, \
             file_name = excluded.file_name, content_type = excluded.content_type, \
             size_bytes = excluded.size_bytes, storage_key = excluded.storage_key, \
             owner = 'scheduler', status = 'ready', created_at = excluded.created_at",
        )
        .bind(attachment.id)
        .bind(event_id)
        .bind(attachment.file_name.as_str())
        .bind(attachment.content_type.as_str())
        .bind(attachment.size_bytes)
        .bind(storage_key.as_str())
        .bind(attachment.created_at)
        .execute(&mut **transaction)
        .await?;
    }

    Ok(())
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
                attachments: None,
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
    async fn upsert_preserves_user_description_and_reindexes_it() {
        let pool = test_pool().await;
        let event = message(ScheduleEventType::Created, ScheduleStatus::Active);
        let payload = serde_json::json!({});
        let stored = upsert_event(&pool, &event, &payload)
            .await
            .expect("insert succeeds");

        sqlx::query("UPDATE memory_events SET description = 'user note' WHERE id = ?")
            .bind(stored.event_id)
            .execute(&pool)
            .await
            .expect("description update succeeds");

        let mut updated = event.clone();
        updated.event_type = ScheduleEventType::Updated;
        updated.schedule.title = "Renamed".to_owned();
        let result = upsert_event(&pool, &updated, &payload)
            .await
            .expect("update succeeds");

        assert_eq!(result.outcome, ApplyOutcome::Updated);
        assert_eq!(result.description.as_deref(), Some("user note"));

        let from_db: Option<String> =
            sqlx::query_scalar("SELECT description FROM memory_events WHERE id = ?")
                .bind(stored.event_id)
                .fetch_one(&pool)
                .await
                .expect("description lookup succeeds");
        assert_eq!(from_db.as_deref(), Some("user note"));

        let hits: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM memory_events_fts WHERE memory_events_fts MATCH ?",
        )
        .bind("\"note\"")
        .fetch_one(&pool)
        .await
        .expect("fts count succeeds");
        assert_eq!(hits, 1);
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

    fn attachment(id: Uuid) -> crate::kafka::schedule_event::ScheduleAttachmentSnapshot {
        crate::kafka::schedule_event::ScheduleAttachmentSnapshot {
            id,
            file_name: format!("file-{id}.png"),
            content_type: "image/png".to_owned(),
            size_bytes: 3,
            created_at: Utc::now(),
        }
    }

    async fn attachment_count(pool: &SqlitePool, owner: &str) -> i64 {
        sqlx::query_scalar("SELECT COUNT(*) FROM memory_attachments WHERE owner = ?")
            .bind(owner)
            .fetch_one(pool)
            .await
            .expect("attachment count succeeds")
    }

    #[tokio::test]
    async fn upsert_mirrors_scheduler_attachments() {
        let pool = test_pool().await;
        let mut event = message(ScheduleEventType::Updated, ScheduleStatus::Active);
        let first = attachment(Uuid::now_v7());
        event.schedule.attachments = Some(vec![first.clone()]);

        let stored = upsert_event(&pool, &event, &serde_json::json!({}))
            .await
            .expect("upsert succeeds");

        assert_eq!(attachment_count(&pool, "scheduler").await, 1);
        let storage_key: String =
            sqlx::query_scalar("SELECT storage_key FROM memory_attachments WHERE id = ?")
                .bind(first.id)
                .fetch_one(&pool)
                .await
                .expect("storage key query succeeds");
        assert_eq!(
            storage_key,
            format!(
                "schedules/{}/{}",
                event.schedule.id.simple(),
                first.id.simple()
            )
        );
        let event_id: Uuid =
            sqlx::query_scalar("SELECT memory_event_id FROM memory_attachments WHERE id = ?")
                .bind(first.id)
                .fetch_one(&pool)
                .await
                .expect("event id query succeeds");
        assert_eq!(event_id, stored.event_id);
    }

    #[tokio::test]
    async fn upsert_replaces_mirror_but_keeps_e_brain_attachments() {
        let pool = test_pool().await;
        let mut event = message(ScheduleEventType::Updated, ScheduleStatus::Active);
        let first = attachment(Uuid::now_v7());
        let second = attachment(Uuid::now_v7());
        event.schedule.attachments = Some(vec![first.clone(), second]);

        let stored = upsert_event(&pool, &event, &serde_json::json!({}))
            .await
            .expect("first upsert succeeds");

        let own_id = Uuid::now_v7();
        sqlx::query(
            "INSERT INTO memory_attachments (id, memory_event_id, file_name, content_type, \
             size_bytes, storage_key, owner, status, created_at) \
             VALUES (?, ?, 'own.txt', 'text/plain', 1, ?, 'e_brain', 'ready', ?)",
        )
        .bind(own_id)
        .bind(stored.event_id)
        .bind(format!(
            "memory/{}/{}",
            stored.event_id.simple(),
            own_id.simple()
        ))
        .bind(Utc::now())
        .execute(&pool)
        .await
        .expect("e_brain attachment insert succeeds");

        event.schedule.attachments = Some(vec![first]);
        upsert_event(&pool, &event, &serde_json::json!({}))
            .await
            .expect("second upsert succeeds");

        assert_eq!(attachment_count(&pool, "scheduler").await, 1);
        assert_eq!(attachment_count(&pool, "e_brain").await, 1);
    }

    #[tokio::test]
    async fn historical_delete_removes_only_mirrored_attachments() {
        let pool = test_pool().await;
        let mut event = message(ScheduleEventType::Updated, ScheduleStatus::Archived);
        event.schedule.attachments = Some(vec![attachment(Uuid::now_v7())]);

        let stored = upsert_event(&pool, &event, &serde_json::json!({}))
            .await
            .expect("upsert succeeds");

        let own_id = Uuid::now_v7();
        sqlx::query(
            "INSERT INTO memory_attachments (id, memory_event_id, file_name, content_type, \
             size_bytes, storage_key, owner, status, created_at) \
             VALUES (?, ?, 'own.txt', 'text/plain', 1, ?, 'e_brain', 'ready', ?)",
        )
        .bind(own_id)
        .bind(stored.event_id)
        .bind(format!(
            "memory/{}/{}",
            stored.event_id.simple(),
            own_id.simple()
        ))
        .bind(Utc::now())
        .execute(&pool)
        .await
        .expect("e_brain attachment insert succeeds");

        let outcome = delete_event(&pool, &event).await.expect("delete succeeds");

        assert_eq!(outcome, ApplyOutcome::KeptHistorical);
        assert_eq!(row_count(&pool).await, 1);
        assert_eq!(attachment_count(&pool, "scheduler").await, 0);
        assert_eq!(attachment_count(&pool, "e_brain").await, 1);
    }
}
