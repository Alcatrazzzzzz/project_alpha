//! Schedule event contract and its application to the memory store.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use uuid::Uuid;

use crate::kafka::producer::{self, ACK_SOURCE, ScheduleAck};
use crate::kafka::store::{self, ApplyOutcome};
use crate::shared::embedding::Embedder;
use crate::shared::error::AppError;
use crate::shared::models::MemoryEmbedding;
use crate::shared::state::AppState;

/// Kind of change published by the scheduler.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum ScheduleEventType {
    /// A schedule entry was created.
    Created,
    /// A schedule entry was updated.
    Updated,
    /// A task was marked as completed.
    Completed,
    /// A task completion was reverted.
    Uncompleted,
    /// A schedule entry was deleted.
    Deleted,
}

/// Lifecycle state of a schedule entry.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
pub(crate) enum ScheduleStatus {
    /// The entry is still in the calendar.
    Active,
    /// The entry belongs to history.
    Archived,
}

/// A message published to `schedule.events` by the .NET scheduler.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ScheduleEventMessage {
    /// Unique identifier of this publication.
    pub(crate) event_id: Uuid,
    /// Kind of change.
    pub(crate) event_type: ScheduleEventType,
    /// When the scheduler published the message.
    pub(crate) published_at: DateTime<Utc>,
    /// Producer namespace, such as `life_scheduler.schedule`.
    pub(crate) source: String,
    /// Identifier of the schedule entry inside the producer.
    pub(crate) source_ref: String,
    /// Human-readable representation stored verbatim.
    pub(crate) raw_content: String,
    /// Snapshot of the schedule entry at publication time.
    pub(crate) schedule: ScheduleSnapshot,
}

/// Ready attachment published with a schedule snapshot.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ScheduleAttachmentSnapshot {
    /// Identifier of the attachment inside the scheduler.
    pub(crate) id: Uuid,
    /// Original file name shown to the user.
    pub(crate) file_name: String,
    /// MIME type of the file.
    pub(crate) content_type: String,
    /// File size in bytes.
    pub(crate) size_bytes: i64,
    /// When the attachment was added.
    pub(crate) created_at: DateTime<Utc>,
}

/// Schedule fields needed to store and delete a memory event.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ScheduleSnapshot {
    /// Identifier of the schedule entry.
    pub(crate) id: Uuid,
    /// Short human-readable title.
    pub(crate) title: String,
    /// Lifecycle state.
    pub(crate) status: ScheduleStatus,
    /// Start instant in UTC.
    pub(crate) occurred_at: DateTime<Utc>,
    /// End instant in UTC, when the entry has a time range.
    pub(crate) occurred_until: Option<DateTime<Utc>>,
    /// Completion instant in UTC, when a task was completed.
    pub(crate) completed_at: Option<DateTime<Utc>>,
    /// Ready attachments; `None` when an older producer omits the field.
    #[serde(default)]
    pub(crate) attachments: Option<Vec<ScheduleAttachmentSnapshot>>,
}

/// Parses and applies one Kafka message, then confirms it back to the scheduler.
///
/// # Errors
///
/// Returns [`AppError::Serialization`] for malformed JSON,
/// [`AppError::BadRequest`] for contract violations, [`AppError::Database`]
/// when the event cannot be stored, and [`AppError::Kafka`] when the
/// acknowledgement cannot be delivered.
pub(crate) async fn handle_schedule_event(
    state: &AppState,
    payload: &[u8],
) -> Result<ApplyOutcome, AppError> {
    let value: serde_json::Value = serde_json::from_slice(payload)?;
    let message: ScheduleEventMessage = serde_json::from_value(value.clone())?;
    tracing::debug!(
        event_id = %message.event_id,
        published_at = %message.published_at,
        event_type = ?message.event_type,
        "received schedule event"
    );
    validate(&message)?;
    let outcome = apply_schedule_event(&state.db, &state.embedder, &message, &value).await?;
    publish_ack(state, &message, outcome).await?;
    Ok(outcome)
}

/// Confirms a durable event back to the scheduler.
///
/// A failed acknowledgement returns an error so the offset is not committed and
/// the event is replayed; applying an event twice is idempotent.
async fn publish_ack(
    state: &AppState,
    message: &ScheduleEventMessage,
    outcome: ApplyOutcome,
) -> Result<(), AppError> {
    let ack = ScheduleAck {
        event_id: message.event_id,
        event_type: message.event_type,
        source: ACK_SOURCE,
        source_ref: message.source_ref.clone(),
        stored_at: Utc::now(),
        outcome,
    };
    producer::publish_ack(&state.ack_producer, &state.ack_topic, &ack).await
}

/// Applies a validated event: upserts it, or deletes it unless historical.
///
/// # Errors
///
/// Returns [`AppError::Database`] when the store operation fails.
pub(crate) async fn apply_schedule_event(
    pool: &SqlitePool,
    embedder: &Embedder,
    message: &ScheduleEventMessage,
    payload: &serde_json::Value,
) -> Result<ApplyOutcome, AppError> {
    if message.event_type == ScheduleEventType::Deleted {
        return store::delete_event(pool, message).await;
    }

    let result = store::upsert_event(pool, message, payload).await?;
    if result.content_changed {
        refresh_embedding(
            pool,
            embedder,
            result.event_id,
            &message.schedule.title,
            &message.raw_content,
        )
        .await;
    }

    Ok(result.outcome)
}

/// Checks invariants that the JSON contract cannot express.
fn validate(message: &ScheduleEventMessage) -> Result<(), AppError> {
    if message.source.trim().is_empty() {
        return Err(AppError::BadRequest("source must not be empty".to_owned()));
    }
    if message.source_ref.trim().is_empty() {
        return Err(AppError::BadRequest(
            "source_ref must not be empty".to_owned(),
        ));
    }
    if message.schedule.title.trim().is_empty() {
        return Err(AppError::BadRequest("title must not be empty".to_owned()));
    }
    if let Some(until) = message.schedule.occurred_until
        && until < message.schedule.occurred_at
    {
        return Err(AppError::BadRequest(
            "occurred_until must not be before occurred_at".to_owned(),
        ));
    }

    let source_ref = Uuid::parse_str(&message.source_ref).map_err(|_| {
        AppError::BadRequest(format!("source_ref `{}` is not a UUID", message.source_ref))
    })?;
    if source_ref != message.schedule.id {
        return Err(AppError::BadRequest(
            "source_ref must match schedule.id".to_owned(),
        ));
    }

    Ok(())
}

/// Recomputes the derived embedding after a content change, best-effort.
async fn refresh_embedding(
    pool: &SqlitePool,
    embedder: &Embedder,
    event_id: Uuid,
    title: &str,
    raw_content: &str,
) {
    let passage = format!("{title}\n\n{raw_content}");
    match embedder.embed_document(passage).await {
        Ok(vector) => {
            let embedding = MemoryEmbedding {
                memory_event_id: event_id,
                model: embedder.model_id().to_owned(),
                vector,
            };
            if let Err(error) = sqlx::query(
                "INSERT INTO memory_embeddings (memory_event_id, model, vector) VALUES (?, ?, ?) \
                 ON CONFLICT(memory_event_id, model) DO UPDATE SET vector = excluded.vector",
            )
            .bind(event_id)
            .bind(embedder.model_id())
            .bind(embedding.vector_blob())
            .execute(pool)
            .await
            {
                tracing::warn!(
                    event_id = %event_id,
                    %error,
                    "schedule event stored, but the embedding could not be persisted"
                );
            }
        }
        Err(error) => {
            tracing::warn!(
                event_id = %event_id,
                %error,
                "schedule event stored, but the embedding could not be computed"
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use chrono::TimeZone;

    use super::*;

    const SAMPLE: &str = r#"{
        "eventId": "01934b7e-3a7d-7f7a-9b0e-1f2a3b4c5d6e",
        "eventType": "updated",
        "publishedAt": "2026-11-30T18:00:00+00:00",
        "source": "life_scheduler.schedule",
        "sourceRef": "01934b7e-3a7d-7f7a-9b0e-1f2a3b4c5d6e",
        "rawContent": "Kafka E2E\n2026-12-01 10:00-11:00",
        "schedule": {
            "id": "01934b7e-3a7d-7f7a-9b0e-1f2a3b4c5d6e",
            "title": "Kafka E2E",
            "icon": null,
            "kind": "Task",
            "status": "Archived",
            "recurrence": "None",
            "date": "2026-12-01",
            "start": "10:00:00",
            "end": "11:00:00",
            "notes": "smoke",
            "reward": null,
            "stackAfterId": null,
            "occurredAt": "2026-12-01T07:00:00Z",
            "occurredUntil": "2026-12-01T08:00:00Z",
            "completedAt": "2026-11-30T18:05:00+00:00",
            "archivedAt": null,
            "createdAt": "2026-11-30T17:00:00+00:00"
        }
    }"#;

    #[test]
    fn parses_scheduler_contract_and_ignores_extra_fields() {
        let message: ScheduleEventMessage =
            serde_json::from_str(SAMPLE).expect("sample contract parses");

        assert_eq!(message.event_type, ScheduleEventType::Updated);
        assert_eq!(message.schedule.status, ScheduleStatus::Archived);
        assert!(message.schedule.completed_at.is_some());
        assert_eq!(
            message.schedule.occurred_at,
            Utc.with_ymd_and_hms(2026, 12, 1, 7, 0, 0)
                .single()
                .expect("valid datetime")
        );
        assert_eq!(
            message.schedule.occurred_until,
            Some(
                Utc.with_ymd_and_hms(2026, 12, 1, 8, 0, 0)
                    .single()
                    .expect("valid datetime")
            )
        );
    }

    #[test]
    fn rejects_source_ref_mismatch() {
        let mut message: ScheduleEventMessage =
            serde_json::from_str(SAMPLE).expect("sample contract parses");
        message.source_ref = Uuid::now_v7().to_string();

        assert!(matches!(validate(&message), Err(AppError::BadRequest(_))));
    }

    #[test]
    fn parses_attachments_and_tolerates_old_messages() {
        let mut value: serde_json::Value = serde_json::from_str(SAMPLE).expect("sample json");
        value["schedule"]["attachments"] = serde_json::json!([{
            "id": "01934b7e-3a7d-7f7a-9b0e-1f2a3b4c5d6f",
            "fileName": "photo.png",
            "contentType": "image/png",
            "sizeBytes": 123,
            "createdAt": "2026-12-01T10:00:00+00:00"
        }]);

        let message: ScheduleEventMessage = serde_json::from_value(value).expect("message parses");
        let attachments = message.schedule.attachments.expect("attachments present");
        assert_eq!(attachments.len(), 1);
        assert_eq!(attachments[0].file_name, "photo.png");
        assert_eq!(attachments[0].size_bytes, 123);

        let old: ScheduleEventMessage = serde_json::from_str(SAMPLE).expect("old message parses");
        assert!(old.schedule.attachments.is_none());
    }
}
