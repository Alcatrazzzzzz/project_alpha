//! Attachment upload, confirmation, presigned URLs, and deletion.
//!
//! Files live in S3-compatible storage; SQLite keeps only metadata. Attachments
//! mirrored from the scheduler are read-only here and are managed by the Kafka
//! sync in `crate::kafka::store`.

use std::collections::BTreeMap;

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use uuid::Uuid;

use crate::shared::error::AppError;
use crate::shared::state::AppState;
use crate::shared::storage::{Disposition, ObjectStorage};

/// Maximum size of one attachment.
const MAX_FILE_BYTES: i64 = 25 * 1024 * 1024;
/// Maximum number of e_brain-owned attachments per event.
const MAX_FILES_PER_EVENT: i64 = 10;
/// Maximum total size of e_brain-owned attachments per event.
const MAX_TOTAL_BYTES_PER_EVENT: i64 = 100 * 1024 * 1024;
/// Abandoned uploads older than this are removed on the next create.
const PENDING_TTL_HOURS: i64 = 1;

/// Request body for creating an upload ticket.
#[derive(Debug, Deserialize)]
pub(crate) struct CreateAttachmentRequest {
    pub(crate) file_name: String,
    pub(crate) content_type: String,
    pub(crate) size_bytes: i64,
}

/// Direct upload instructions returned to the browser.
#[derive(Debug, Serialize)]
pub(crate) struct UploadTicketResponse {
    pub(crate) url: String,
    pub(crate) method: &'static str,
    pub(crate) headers: BTreeMap<String, String>,
}

/// Response to a create request.
#[derive(Debug, Serialize)]
pub(crate) struct CreateAttachmentResponse {
    pub(crate) id: Uuid,
    pub(crate) file_name: String,
    pub(crate) content_type: String,
    pub(crate) size_bytes: i64,
    pub(crate) expires_at: DateTime<Utc>,
    pub(crate) upload: UploadTicketResponse,
}

/// Presigned download URL.
#[derive(Debug, Serialize)]
pub(crate) struct AttachmentUrlResponse {
    pub(crate) url: String,
    pub(crate) expires_at: DateTime<Utc>,
    pub(crate) content_type: String,
    pub(crate) file_name: String,
}

/// One attachment as returned in the event card.
#[derive(Debug, Serialize)]
pub(crate) struct AttachmentView {
    pub(crate) id: Uuid,
    pub(crate) file_name: String,
    pub(crate) content_type: String,
    pub(crate) size_bytes: i64,
    pub(crate) owner: String,
    pub(crate) created_at: DateTime<Utc>,
}

/// Query for the presigned URL endpoint.
#[derive(Debug, Deserialize)]
pub(crate) struct AttachmentUrlQuery {
    pub(crate) disposition: Option<String>,
}

#[derive(Debug, sqlx::FromRow)]
struct AttachmentRow {
    id: Uuid,
    file_name: String,
    content_type: String,
    size_bytes: i64,
    storage_key: String,
    owner: String,
    status: String,
    created_at: DateTime<Utc>,
}

impl From<AttachmentRow> for AttachmentView {
    fn from(row: AttachmentRow) -> Self {
        Self {
            id: row.id,
            file_name: row.file_name,
            content_type: row.content_type,
            size_bytes: row.size_bytes,
            owner: row.owner,
            created_at: row.created_at,
        }
    }
}

/// `POST /events/{id}/attachments` — creates a pending row and an upload ticket.
///
/// # Errors
///
/// Returns [`AppError::Storage`] when storage is not configured,
/// [`AppError::BadRequest`] when validation fails, and [`AppError::NotFound`]
/// when the event does not exist.
pub(crate) async fn create_attachment(
    State(state): State<AppState>,
    Path(event_id): Path<Uuid>,
    Json(request): Json<CreateAttachmentRequest>,
) -> Result<(StatusCode, Json<CreateAttachmentResponse>), AppError> {
    let storage = require_storage(&state)?;
    let response = create_attachment_inner(&state.db, storage, event_id, request).await?;

    Ok((StatusCode::CREATED, Json(response)))
}

/// `POST /events/{id}/attachments/{attachment_id}/confirm` — verifies the object.
///
/// # Errors
///
/// Returns [`AppError::Storage`] when storage is not configured,
/// [`AppError::NotFound`] when the attachment or object is missing, and
/// [`AppError::BadRequest`] when the uploaded object does not match the ticket.
pub(crate) async fn confirm_attachment(
    State(state): State<AppState>,
    Path((event_id, attachment_id)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode, AppError> {
    let storage = require_storage(&state)?;
    confirm_attachment_inner(&state.db, storage, event_id, attachment_id).await?;

    Ok(StatusCode::NO_CONTENT)
}

/// `GET /events/{id}/attachments/{attachment_id}/url` — presigns a download.
///
/// # Errors
///
/// Returns [`AppError::Storage`] when storage is not configured and
/// [`AppError::NotFound`] when the attachment is missing or not ready.
pub(crate) async fn attachment_url(
    State(state): State<AppState>,
    Path((event_id, attachment_id)): Path<(Uuid, Uuid)>,
    Query(query): Query<AttachmentUrlQuery>,
) -> Result<Json<AttachmentUrlResponse>, AppError> {
    let storage = require_storage(&state)?;
    let response = attachment_url_inner(&state.db, storage, event_id, attachment_id, query).await?;

    Ok(Json(response))
}

/// `DELETE /events/{id}/attachments/{attachment_id}` — removes an e_brain-owned file.
///
/// # Errors
///
/// Returns [`AppError::Storage`] when storage is not configured,
/// [`AppError::NotFound`] when the attachment is missing, and
/// [`AppError::Conflict`] for attachments mirrored from the scheduler.
pub(crate) async fn delete_attachment(
    State(state): State<AppState>,
    Path((event_id, attachment_id)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode, AppError> {
    let storage = require_storage(&state)?;
    delete_attachment_inner(&state.db, storage, event_id, attachment_id).await?;

    Ok(StatusCode::NO_CONTENT)
}

/// Loads ready attachments for the event card.
///
/// # Errors
///
/// Returns [`AppError::Database`] when the query fails.
pub(crate) async fn load_for_event(
    pool: &SqlitePool,
    event_id: Uuid,
) -> Result<Vec<AttachmentView>, AppError> {
    let rows: Vec<AttachmentRow> = sqlx::query_as(
        "SELECT id, memory_event_id, file_name, content_type, size_bytes, storage_key, \
         owner, status, created_at FROM memory_attachments \
         WHERE memory_event_id = ? AND status = 'ready' ORDER BY rowid",
    )
    .bind(event_id)
    .fetch_all(pool)
    .await?;

    Ok(rows.into_iter().map(AttachmentView::from).collect())
}

async fn create_attachment_inner(
    pool: &SqlitePool,
    storage: &dyn ObjectStorage,
    event_id: Uuid,
    request: CreateAttachmentRequest,
) -> Result<CreateAttachmentResponse, AppError> {
    let file_name = request.file_name.trim().to_owned();
    let content_type = request.content_type.trim().to_owned();

    if file_name.is_empty() {
        return Err(AppError::BadRequest(
            "file_name must not be empty".to_owned(),
        ));
    }
    if file_name.chars().count() > 255 {
        return Err(AppError::BadRequest(
            "file_name must not exceed 255 characters".to_owned(),
        ));
    }
    if content_type.is_empty() {
        return Err(AppError::BadRequest(
            "content_type must not be empty".to_owned(),
        ));
    }
    if content_type.len() > 127 {
        return Err(AppError::BadRequest(
            "content_type must not exceed 127 characters".to_owned(),
        ));
    }
    if request.size_bytes <= 0 || request.size_bytes > MAX_FILE_BYTES {
        return Err(AppError::BadRequest(
            "file size must be between 1 byte and 25 MiB".to_owned(),
        ));
    }

    let event_exists: Option<i64> = sqlx::query_scalar("SELECT 1 FROM memory_events WHERE id = ?")
        .bind(event_id)
        .fetch_optional(pool)
        .await?;
    if event_exists.is_none() {
        return Err(AppError::NotFound(format!(
            "memory event {event_id} does not exist"
        )));
    }

    cleanup_stale_pending(pool, storage).await;

    let (count, total_bytes): (i64, i64) = sqlx::query_as(
        "SELECT COUNT(*), COALESCE(SUM(size_bytes), 0) FROM memory_attachments \
         WHERE memory_event_id = ? AND owner = 'e_brain' AND status IN ('pending', 'ready')",
    )
    .bind(event_id)
    .fetch_one(pool)
    .await?;

    if count >= MAX_FILES_PER_EVENT {
        return Err(AppError::BadRequest(format!(
            "an event can have at most {MAX_FILES_PER_EVENT} attachments"
        )));
    }
    if total_bytes + request.size_bytes > MAX_TOTAL_BYTES_PER_EVENT {
        return Err(AppError::BadRequest(
            "attachments would exceed the 100 MiB total limit".to_owned(),
        ));
    }

    let id = Uuid::now_v7();
    let storage_key = format!("memory/{}/{}", event_id.simple(), id.simple());
    let created_at = Utc::now();

    sqlx::query(
        "INSERT INTO memory_attachments (id, memory_event_id, file_name, content_type, \
         size_bytes, storage_key, owner, status, created_at) \
         VALUES (?, ?, ?, ?, ?, ?, 'e_brain', 'pending', ?)",
    )
    .bind(id)
    .bind(event_id)
    .bind(file_name.as_str())
    .bind(content_type.as_str())
    .bind(request.size_bytes)
    .bind(storage_key.as_str())
    .bind(created_at)
    .execute(pool)
    .await?;

    let ticket = storage.presign_put(&storage_key, &content_type).await?;

    Ok(CreateAttachmentResponse {
        id,
        file_name,
        content_type,
        size_bytes: request.size_bytes,
        expires_at: ticket.expires_at,
        upload: UploadTicketResponse {
            url: ticket.url,
            method: ticket.method,
            headers: ticket.headers.into_iter().collect(),
        },
    })
}

async fn confirm_attachment_inner(
    pool: &SqlitePool,
    storage: &dyn ObjectStorage,
    event_id: Uuid,
    attachment_id: Uuid,
) -> Result<(), AppError> {
    let Some(row) = load_row(pool, event_id, attachment_id).await? else {
        return Err(AppError::NotFound(format!(
            "attachment {attachment_id} does not exist"
        )));
    };

    if row.owner != "e_brain" {
        return Err(AppError::Conflict(
            "scheduler attachments cannot be confirmed here".to_owned(),
        ));
    }
    if row.status == "ready" {
        return Ok(());
    }

    let Some(stored) = storage.stat(&row.storage_key).await? else {
        discard_attachment(pool, storage, &row).await;
        return Err(AppError::NotFound(
            "uploaded object was not found; start the upload again".to_owned(),
        ));
    };

    if stored.size_bytes <= 0
        || stored.size_bytes > MAX_FILE_BYTES
        || stored.size_bytes != row.size_bytes
    {
        discard_attachment(pool, storage, &row).await;
        return Err(AppError::BadRequest(
            "uploaded file size does not match the ticket".to_owned(),
        ));
    }

    if let Some(content_type) = &stored.content_type
        && !content_type.eq_ignore_ascii_case(&row.content_type)
    {
        discard_attachment(pool, storage, &row).await;
        return Err(AppError::BadRequest(
            "uploaded file type does not match the ticket".to_owned(),
        ));
    }

    let ready_bytes: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(size_bytes), 0) FROM memory_attachments \
         WHERE memory_event_id = ? AND owner = 'e_brain' AND status = 'ready' AND id != ?",
    )
    .bind(event_id)
    .bind(attachment_id)
    .fetch_one(pool)
    .await?;

    if ready_bytes + stored.size_bytes > MAX_TOTAL_BYTES_PER_EVENT {
        discard_attachment(pool, storage, &row).await;
        return Err(AppError::BadRequest(
            "attachments would exceed the 100 MiB total limit".to_owned(),
        ));
    }

    sqlx::query("UPDATE memory_attachments SET size_bytes = ?, status = 'ready' WHERE id = ?")
        .bind(stored.size_bytes)
        .bind(attachment_id)
        .execute(pool)
        .await?;

    Ok(())
}

async fn attachment_url_inner(
    pool: &SqlitePool,
    storage: &dyn ObjectStorage,
    event_id: Uuid,
    attachment_id: Uuid,
    query: AttachmentUrlQuery,
) -> Result<AttachmentUrlResponse, AppError> {
    let Some(row) = load_row(pool, event_id, attachment_id).await? else {
        return Err(AppError::NotFound(format!(
            "attachment {attachment_id} does not exist"
        )));
    };
    if row.status != "ready" {
        return Err(AppError::NotFound(format!(
            "attachment {attachment_id} is not ready"
        )));
    }

    let disposition = match query.disposition.as_deref() {
        Some("attachment") => Disposition::Attachment,
        _ => Disposition::Inline,
    };
    let ticket = storage
        .presign_get(
            &row.storage_key,
            &row.content_type,
            &row.file_name,
            disposition,
        )
        .await?;

    Ok(AttachmentUrlResponse {
        url: ticket.url,
        expires_at: ticket.expires_at,
        content_type: row.content_type,
        file_name: row.file_name,
    })
}

async fn delete_attachment_inner(
    pool: &SqlitePool,
    storage: &dyn ObjectStorage,
    event_id: Uuid,
    attachment_id: Uuid,
) -> Result<(), AppError> {
    let Some(row) = load_row(pool, event_id, attachment_id).await? else {
        return Err(AppError::NotFound(format!(
            "attachment {attachment_id} does not exist"
        )));
    };

    if row.owner != "e_brain" {
        return Err(AppError::Conflict(
            "scheduler attachments are managed by the scheduler".to_owned(),
        ));
    }

    // Metadata first: an orphaned object is recoverable, a lost row is not.
    sqlx::query("DELETE FROM memory_attachments WHERE id = ?")
        .bind(attachment_id)
        .execute(pool)
        .await?;

    if let Err(error) = storage.delete(&row.storage_key).await {
        tracing::warn!(
            attachment_id = %attachment_id,
            %error,
            "attachment row removed, but the object could not be deleted"
        );
    }

    Ok(())
}

async fn load_row(
    pool: &SqlitePool,
    event_id: Uuid,
    attachment_id: Uuid,
) -> Result<Option<AttachmentRow>, AppError> {
    let row = sqlx::query_as(
        "SELECT id, memory_event_id, file_name, content_type, size_bytes, storage_key, \
         owner, status, created_at FROM memory_attachments \
         WHERE id = ? AND memory_event_id = ?",
    )
    .bind(attachment_id)
    .bind(event_id)
    .fetch_optional(pool)
    .await?;

    Ok(row)
}

async fn discard_attachment(pool: &SqlitePool, storage: &dyn ObjectStorage, row: &AttachmentRow) {
    if let Err(error) = sqlx::query("DELETE FROM memory_attachments WHERE id = ?")
        .bind(row.id)
        .execute(pool)
        .await
    {
        tracing::warn!(attachment_id = %row.id, %error, "failed to remove rejected attachment row");
    }

    if let Err(error) = storage.delete(&row.storage_key).await {
        tracing::warn!(
            attachment_id = %row.id,
            %error,
            "failed to remove rejected attachment object"
        );
    }
}

async fn cleanup_stale_pending(pool: &SqlitePool, storage: &dyn ObjectStorage) {
    let rows: Vec<(Uuid, String, DateTime<Utc>)> = match sqlx::query_as(
        "SELECT id, storage_key, created_at FROM memory_attachments \
         WHERE owner = 'e_brain' AND status = 'pending'",
    )
    .fetch_all(pool)
    .await
    {
        Ok(rows) => rows,
        Err(error) => {
            tracing::warn!(%error, "could not inspect stale attachment uploads");
            return;
        }
    };

    let cutoff = Utc::now() - chrono::Duration::hours(PENDING_TTL_HOURS);

    for (id, storage_key, created_at) in rows {
        if created_at >= cutoff {
            continue;
        }

        if let Err(error) = sqlx::query("DELETE FROM memory_attachments WHERE id = ?")
            .bind(id)
            .execute(pool)
            .await
        {
            tracing::warn!(attachment_id = %id, %error, "could not remove stale upload row");
            continue;
        }

        if let Err(error) = storage.delete(&storage_key).await {
            tracing::warn!(attachment_id = %id, %error, "could not remove stale upload object");
        }
    }
}

fn require_storage(state: &AppState) -> Result<&dyn ObjectStorage, AppError> {
    state
        .storage
        .as_deref()
        .ok_or_else(|| AppError::Storage("attachment storage is not configured".to_owned()))
}

#[cfg(test)]
mod tests {
    use chrono::TimeZone;
    use sqlx::sqlite::SqlitePoolOptions;

    use super::*;
    use crate::db;
    use crate::shared::storage::fake::FakeStorage;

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
             VALUES (?, ?, NULL, ?, 'test', 'ref', 'title', 'content', '{}', '[]')",
        )
        .bind(id)
        .bind(
            Utc.with_ymd_and_hms(2026, 12, 4, 9, 0, 0)
                .single()
                .expect("valid datetime"),
        )
        .bind(Utc::now())
        .execute(pool)
        .await
        .expect("event insert succeeds");

        id
    }

    fn request(size_bytes: i64) -> CreateAttachmentRequest {
        CreateAttachmentRequest {
            file_name: "photo.png".to_owned(),
            content_type: "image/png".to_owned(),
            size_bytes,
        }
    }

    async fn create_ready(
        pool: &SqlitePool,
        storage: &FakeStorage,
        event_id: Uuid,
        size_bytes: i64,
    ) -> Uuid {
        let created = create_attachment_inner(pool, storage, event_id, request(size_bytes))
            .await
            .expect("create succeeds");
        storage.insert(
            &format!("memory/{}/{}", event_id.simple(), created.id.simple()),
            size_bytes,
            Some("image/png"),
        );
        confirm_attachment_inner(pool, storage, event_id, created.id)
            .await
            .expect("confirm succeeds");

        created.id
    }

    #[tokio::test]
    async fn create_writes_pending_row_and_returns_ticket() {
        let pool = test_pool().await;
        let event_id = insert_event(&pool).await;
        let storage = FakeStorage::new();

        let response = create_attachment_inner(&pool, &storage, event_id, request(3))
            .await
            .expect("create succeeds");

        assert_eq!(response.size_bytes, 3);
        assert_eq!(response.upload.method, "PUT");
        let status: String =
            sqlx::query_scalar("SELECT status FROM memory_attachments WHERE id = ?")
                .bind(response.id)
                .fetch_one(&pool)
                .await
                .expect("status query succeeds");
        assert_eq!(status, "pending");
    }

    #[tokio::test]
    async fn create_rejects_missing_event() {
        let pool = test_pool().await;
        let storage = FakeStorage::new();

        let error = create_attachment_inner(&pool, &storage, Uuid::now_v7(), request(3))
            .await
            .expect_err("missing event is rejected");

        assert!(matches!(error, AppError::NotFound(_)));
    }

    #[tokio::test]
    async fn create_rejects_oversized_file() {
        let pool = test_pool().await;
        let event_id = insert_event(&pool).await;
        let storage = FakeStorage::new();

        let error = create_attachment_inner(&pool, &storage, event_id, request(MAX_FILE_BYTES + 1))
            .await
            .expect_err("oversized file is rejected");

        assert!(matches!(error, AppError::BadRequest(_)));
    }

    #[tokio::test]
    async fn create_rejects_eleventh_attachment() {
        let pool = test_pool().await;
        let event_id = insert_event(&pool).await;
        let storage = FakeStorage::new();

        for _ in 0..MAX_FILES_PER_EVENT {
            create_attachment_inner(&pool, &storage, event_id, request(1))
                .await
                .expect("create succeeds");
        }

        let error = create_attachment_inner(&pool, &storage, event_id, request(1))
            .await
            .expect_err("eleventh file is rejected");

        assert!(matches!(error, AppError::BadRequest(_)));
    }

    #[tokio::test]
    async fn confirm_marks_ready_with_actual_size() {
        let pool = test_pool().await;
        let event_id = insert_event(&pool).await;
        let storage = FakeStorage::new();
        let created = create_attachment_inner(&pool, &storage, event_id, request(3))
            .await
            .expect("create succeeds");
        storage.insert(
            &format!("memory/{}/{}", event_id.simple(), created.id.simple()),
            3,
            Some("image/png"),
        );

        confirm_attachment_inner(&pool, &storage, event_id, created.id)
            .await
            .expect("confirm succeeds");

        let (status, size): (String, i64) =
            sqlx::query_as("SELECT status, size_bytes FROM memory_attachments WHERE id = ?")
                .bind(created.id)
                .fetch_one(&pool)
                .await
                .expect("row query succeeds");
        assert_eq!(status, "ready");
        assert_eq!(size, 3);
    }

    #[tokio::test]
    async fn confirm_rejects_size_mismatch_and_removes_row() {
        let pool = test_pool().await;
        let event_id = insert_event(&pool).await;
        let storage = FakeStorage::new();
        let created = create_attachment_inner(&pool, &storage, event_id, request(3))
            .await
            .expect("create succeeds");
        let key = format!("memory/{}/{}", event_id.simple(), created.id.simple());
        storage.insert(&key, 5, Some("image/png"));

        let error = confirm_attachment_inner(&pool, &storage, event_id, created.id)
            .await
            .expect_err("size mismatch is rejected");

        assert!(matches!(error, AppError::BadRequest(_)));
        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM memory_attachments")
            .fetch_one(&pool)
            .await
            .expect("count query succeeds");
        assert_eq!(count, 0);
        assert_eq!(storage.deleted_keys(), vec![key]);
    }

    #[tokio::test]
    async fn confirm_missing_object_removes_row() {
        let pool = test_pool().await;
        let event_id = insert_event(&pool).await;
        let storage = FakeStorage::new();
        let created = create_attachment_inner(&pool, &storage, event_id, request(3))
            .await
            .expect("create succeeds");

        let error = confirm_attachment_inner(&pool, &storage, event_id, created.id)
            .await
            .expect_err("missing object is rejected");

        assert!(matches!(error, AppError::NotFound(_)));
        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM memory_attachments")
            .fetch_one(&pool)
            .await
            .expect("count query succeeds");
        assert_eq!(count, 0);
    }

    #[tokio::test]
    async fn url_presigns_inline_download() {
        let pool = test_pool().await;
        let event_id = insert_event(&pool).await;
        let storage = FakeStorage::new();
        let attachment_id = create_ready(&pool, &storage, event_id, 3).await;

        let response = attachment_url_inner(
            &pool,
            &storage,
            event_id,
            attachment_id,
            AttachmentUrlQuery { disposition: None },
        )
        .await
        .expect("url succeeds");

        assert!(response.url.contains("inline=1"));
        assert_eq!(response.file_name, "photo.png");
    }

    #[tokio::test]
    async fn delete_rejects_scheduler_owned_attachment() {
        let pool = test_pool().await;
        let event_id = insert_event(&pool).await;
        let storage = FakeStorage::new();
        let attachment_id = Uuid::now_v7();
        sqlx::query(
            "INSERT INTO memory_attachments (id, memory_event_id, file_name, content_type, \
             size_bytes, storage_key, owner, status, created_at) \
             VALUES (?, ?, 'a.pdf', 'application/pdf', 1, ?, 'scheduler', 'ready', ?)",
        )
        .bind(attachment_id)
        .bind(event_id)
        .bind(format!(
            "schedules/{}/{}",
            event_id.simple(),
            attachment_id.simple()
        ))
        .bind(Utc::now())
        .execute(&pool)
        .await
        .expect("scheduler attachment insert succeeds");

        let error = delete_attachment_inner(&pool, &storage, event_id, attachment_id)
            .await
            .expect_err("scheduler attachment is protected");

        assert!(matches!(error, AppError::Conflict(_)));
        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM memory_attachments")
            .fetch_one(&pool)
            .await
            .expect("count query succeeds");
        assert_eq!(count, 1);
    }

    #[tokio::test]
    async fn delete_removes_row_and_object() {
        let pool = test_pool().await;
        let event_id = insert_event(&pool).await;
        let storage = FakeStorage::new();
        let attachment_id = create_ready(&pool, &storage, event_id, 3).await;

        delete_attachment_inner(&pool, &storage, event_id, attachment_id)
            .await
            .expect("delete succeeds");

        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM memory_attachments")
            .fetch_one(&pool)
            .await
            .expect("count query succeeds");
        assert_eq!(count, 0);
        assert_eq!(storage.deleted_keys().len(), 1);
    }

    #[tokio::test]
    async fn load_for_event_returns_ready_only() {
        let pool = test_pool().await;
        let event_id = insert_event(&pool).await;
        let storage = FakeStorage::new();
        let ready = create_ready(&pool, &storage, event_id, 3).await;
        create_attachment_inner(&pool, &storage, event_id, request(4))
            .await
            .expect("pending create succeeds");

        let attachments = load_for_event(&pool, event_id)
            .await
            .expect("list succeeds");

        assert_eq!(attachments.len(), 1);
        assert_eq!(attachments[0].id, ready);
        assert_eq!(attachments[0].owner, "e_brain");
    }
}
