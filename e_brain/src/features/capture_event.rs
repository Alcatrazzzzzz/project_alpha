//! `POST /events` — stores a memory event and its derived embedding.

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{SqliteConnection, SqlitePool};
use uuid::Uuid;

use crate::shared::error::AppError;
use crate::shared::indexing::embedding_passage;
use crate::shared::models::{MemoryEmbedding, MemoryEvent};
use crate::shared::state::AppState;

/// Request body for creating a memory event.
#[derive(Debug, Deserialize)]
pub(crate) struct CreateEventRequest {
    /// When the event happened.
    pub(crate) occurred_at: DateTime<Utc>,
    /// When the event stopped happening, if it is a range.
    pub(crate) occurred_until: Option<DateTime<Utc>>,
    /// Producer, such as `life_scheduler.schedule`.
    pub(crate) source: String,
    /// Identifier of the event inside its source system.
    pub(crate) source_ref: Option<String>,
    /// Short human-readable title.
    pub(crate) title: String,
    /// Original content, stored verbatim.
    pub(crate) raw_content: String,
    /// Free-form description; blank input stores no description.
    #[serde(default)]
    pub(crate) description: Option<String>,
    /// Structured, source-specific data.
    pub(crate) payload: serde_json::Value,
    /// References to entities this event belongs to.
    #[serde(default)]
    pub(crate) entity_refs: Vec<String>,
    /// Category of the event; when omitted the event has no tag.
    #[serde(default)]
    pub(crate) tag_id: Option<String>,
    /// Existing event to attach this one under, if any.
    #[serde(default)]
    pub(crate) parent_id: Option<Uuid>,
}

/// Response body returned after a memory event is stored.
#[derive(Debug, Serialize)]
pub(crate) struct CreateEventResponse {
    /// Identifier of the stored event.
    pub(crate) id: Uuid,
}

impl CreateEventRequest {
    /// Checks invariants that are not expressible in the request types.
    fn validate(&self) -> Result<(), AppError> {
        if self.source.trim().is_empty() {
            return Err(AppError::BadRequest("source must not be empty".to_owned()));
        }
        if self.title.trim().is_empty() {
            return Err(AppError::BadRequest("title must not be empty".to_owned()));
        }
        if let Some(tag_id) = &self.tag_id
            && tag_id.trim().is_empty()
        {
            return Err(AppError::BadRequest("tag_id must not be empty".to_owned()));
        }
        if let Some(until) = self.occurred_until
            && until < self.occurred_at
        {
            return Err(AppError::BadRequest(
                "occurred_until must not be before occurred_at".to_owned(),
            ));
        }
        Ok(())
    }
}

/// `POST /events` — persists a memory event, then embeds it best-effort.
///
/// # Errors
///
/// Returns [`AppError::BadRequest`] for invalid input and [`AppError::Database`]
/// when the event cannot be stored.
pub(crate) async fn capture_event(
    State(state): State<AppState>,
    Json(request): Json<CreateEventRequest>,
) -> Result<(StatusCode, Json<CreateEventResponse>), AppError> {
    request.validate()?;

    let parent_id = request.parent_id;
    let event = MemoryEvent {
        id: Uuid::now_v7(),
        occurred_at: request.occurred_at,
        occurred_until: request.occurred_until,
        ingested_at: Utc::now(),
        source: request.source,
        source_ref: request.source_ref,
        title: request.title,
        raw_content: request.raw_content,
        description: normalize_description(request.description),
        payload: request.payload,
        entity_refs: request.entity_refs,
        tag_id: request.tag_id,
    };

    persist_event(&state.db, &event, parent_id).await?;
    tracing::info!(event_id = %event.id, "memory event stored");

    let passage = embedding_passage(
        &event.title,
        &event.raw_content,
        event.description.as_deref(),
    );
    match state.embedder.embed_document(passage).await {
        Ok(vector) => {
            let embedding = MemoryEmbedding {
                memory_event_id: event.id,
                model: state.embedder.model_id().to_owned(),
                vector,
            };
            if let Err(error) = insert_embedding(&state.db, &embedding).await {
                tracing::warn!(
                    event_id = %event.id,
                    %error,
                    "event stored, but the embedding could not be persisted"
                );
            }
        }
        Err(error) => {
            tracing::warn!(
                event_id = %event.id,
                %error,
                "event stored, but the embedding could not be computed"
            );
        }
    }

    Ok((
        StatusCode::CREATED,
        Json(CreateEventResponse { id: event.id }),
    ))
}

/// Trims the description and stores a blank one as absent.
fn normalize_description(raw: Option<String>) -> Option<String> {
    raw.map(|text| text.trim().to_owned())
        .filter(|text| !text.is_empty())
}

/// Inserts the event, its parent edge, and its FTS row in one transaction.
async fn persist_event(
    pool: &SqlitePool,
    event: &MemoryEvent,
    parent_id: Option<Uuid>,
) -> Result<(), AppError> {
    let entity_refs_json = serde_json::to_string(&event.entity_refs)?;
    let fts_entity_refs = event.entity_refs.join(" ");
    let event_id_text = event.id.hyphenated().to_string();

    let mut transaction = pool.begin().await?;
    if let Some(tag_id) = event.tag_id.as_deref() {
        ensure_tag_exists(&mut transaction, tag_id).await?;
    }
    sqlx::query(
        r#"
        INSERT INTO memory_events (
            id, occurred_at, occurred_until, ingested_at,
            source, source_ref, title, raw_content, description, payload, entity_refs, tag_id
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        "#,
    )
    .bind(event.id)
    .bind(event.occurred_at)
    .bind(event.occurred_until)
    .bind(event.ingested_at)
    .bind(event.source.as_str())
    .bind(event.source_ref.as_deref())
    .bind(event.title.as_str())
    .bind(event.raw_content.as_str())
    .bind(event.description.as_deref())
    .bind(&event.payload)
    .bind(entity_refs_json)
    .bind(event.tag_id.as_deref())
    .execute(&mut *transaction)
    .await?;

    sqlx::query(
        r#"
        INSERT INTO memory_events_fts (event_id, title, raw_content, entity_refs, description)
        VALUES (?, ?, ?, ?, ?)
        "#,
    )
    .bind(event_id_text)
    .bind(event.title.as_str())
    .bind(event.raw_content.as_str())
    .bind(fts_entity_refs)
    .bind(event.description.as_deref().unwrap_or(""))
    .execute(&mut *transaction)
    .await?;

    if let Some(parent_id) = parent_id {
        let parent_exists: i64 =
            sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM memory_events WHERE id = ?)")
                .bind(parent_id)
                .fetch_one(&mut *transaction)
                .await?;
        if parent_exists == 0 {
            return Err(AppError::BadRequest(format!(
                "parent event {parent_id} does not exist"
            )));
        }
        sqlx::query("INSERT INTO memory_event_edges (parent_id, child_id) VALUES (?, ?)")
            .bind(parent_id)
            .bind(event.id)
            .execute(&mut *transaction)
            .await?;
    }

    transaction.commit().await?;
    Ok(())
}

/// Ensures the requested tag exists, returning [`AppError::BadRequest`] otherwise.
async fn ensure_tag_exists(conn: &mut SqliteConnection, tag_id: &str) -> Result<(), AppError> {
    let exists: i64 = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM memory_tags WHERE id = ?)")
        .bind(tag_id)
        .fetch_one(conn)
        .await?;
    if exists == 0 {
        return Err(AppError::BadRequest(format!("tag {tag_id} does not exist")));
    }

    Ok(())
}

/// Inserts a derived embedding row.
async fn insert_embedding(pool: &SqlitePool, embedding: &MemoryEmbedding) -> Result<(), AppError> {
    sqlx::query("INSERT INTO memory_embeddings (memory_event_id, model, vector) VALUES (?, ?, ?)")
        .bind(embedding.memory_event_id)
        .bind(embedding.model.as_str())
        .bind(embedding.vector_blob())
        .execute(pool)
        .await?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;
    use sqlx::sqlite::SqlitePoolOptions;

    use crate::db;

    fn sample_request() -> CreateEventRequest {
        CreateEventRequest {
            occurred_at: Utc
                .with_ymd_and_hms(2026, 11, 29, 10, 0, 0)
                .single()
                .expect("valid datetime"),
            occurred_until: None,
            source: "test".to_owned(),
            source_ref: None,
            title: "title".to_owned(),
            raw_content: "content".to_owned(),
            description: None,
            payload: serde_json::json!({}),
            entity_refs: Vec::new(),
            tag_id: None,
            parent_id: None,
        }
    }

    #[test]
    fn accepts_valid_request() {
        assert!(sample_request().validate().is_ok());
    }

    #[test]
    fn rejects_range_ending_before_start() {
        let mut request = sample_request();
        request.occurred_until = Some(request.occurred_at - chrono::Duration::hours(1));

        assert!(matches!(request.validate(), Err(AppError::BadRequest(_))));
    }

    #[test]
    fn rejects_empty_source() {
        let mut request = sample_request();
        request.source = "   ".to_owned();

        assert!(matches!(request.validate(), Err(AppError::BadRequest(_))));
    }

    #[test]
    fn normalizes_blank_description_to_none() {
        assert_eq!(
            normalize_description(Some("  note  ".to_owned())),
            Some("note".to_owned())
        );
        assert_eq!(normalize_description(Some("   ".to_owned())), None);
        assert_eq!(normalize_description(Some(String::new())), None);
        assert_eq!(normalize_description(None), None);
    }

    #[tokio::test]
    async fn persists_description_and_indexes_it() {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .expect("in-memory sqlite connects");
        db::migrate(&pool).await.expect("migrations apply");

        let event = MemoryEvent {
            id: Uuid::now_v7(),
            occurred_at: Utc::now(),
            occurred_until: None,
            ingested_at: Utc::now(),
            source: "test".to_owned(),
            source_ref: None,
            title: "title".to_owned(),
            raw_content: "content".to_owned(),
            description: Some("hidden detail".to_owned()),
            payload: serde_json::json!({}),
            entity_refs: Vec::new(),
            tag_id: None,
        };

        persist_event(&pool, &event, None)
            .await
            .expect("event persists");

        let stored: Option<String> =
            sqlx::query_scalar("SELECT description FROM memory_events WHERE id = ?")
                .bind(event.id)
                .fetch_one(&pool)
                .await
                .expect("description query succeeds");
        assert_eq!(stored.as_deref(), Some("hidden detail"));

        let indexed: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM memory_events_fts WHERE memory_events_fts MATCH ?",
        )
        .bind("\"detail\"")
        .fetch_one(&pool)
        .await
        .expect("fts query succeeds");
        assert_eq!(indexed, 1);
    }
}
