//! Attachment limits, views, and row helpers shared by feature slices.

use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::SqlitePool;
use uuid::Uuid;

use crate::shared::error::AppError;

/// Maximum size of one attachment.
pub(crate) const MAX_FILE_BYTES: i64 = 25 * 1024 * 1024;
/// Maximum number of e_brain-owned attachments per event.
pub(crate) const MAX_FILES_PER_EVENT: i64 = 10;
/// Maximum total size of e_brain-owned attachments per event.
pub(crate) const MAX_TOTAL_BYTES_PER_EVENT: i64 = 100 * 1024 * 1024;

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

/// Full attachment row, including fields used only by handlers.
#[derive(Debug, sqlx::FromRow)]
pub(crate) struct AttachmentRow {
    pub(crate) id: Uuid,
    pub(crate) file_name: String,
    pub(crate) content_type: String,
    pub(crate) size_bytes: i64,
    pub(crate) storage_key: String,
    pub(crate) owner: String,
    pub(crate) status: String,
    pub(crate) created_at: DateTime<Utc>,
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

/// Loads one attachment row belonging to the event.
///
/// # Errors
///
/// Returns [`AppError::Database`] when the query fails.
pub(crate) async fn load_row(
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

/// Counts e_brain-owned attachments and their total size for an event.
///
/// # Errors
///
/// Returns [`AppError::Database`] when the query fails.
pub(crate) async fn owned_usage(pool: &SqlitePool, event_id: Uuid) -> Result<(i64, i64), AppError> {
    let usage: (i64, i64) = sqlx::query_as(
        "SELECT COUNT(*), COALESCE(SUM(size_bytes), 0) FROM memory_attachments \
         WHERE memory_event_id = ? AND owner = 'e_brain' AND status IN ('pending', 'ready')",
    )
    .bind(event_id)
    .fetch_one(pool)
    .await?;

    Ok(usage)
}

/// Sums the bytes of ready e_brain attachments, ignoring one row.
///
/// # Errors
///
/// Returns [`AppError::Database`] when the query fails.
pub(crate) async fn ready_usage_excluding(
    pool: &SqlitePool,
    event_id: Uuid,
    exclude: Uuid,
) -> Result<i64, AppError> {
    let bytes: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(size_bytes), 0) FROM memory_attachments \
         WHERE memory_event_id = ? AND owner = 'e_brain' AND status = 'ready' AND id != ?",
    )
    .bind(event_id)
    .bind(exclude)
    .fetch_one(pool)
    .await?;

    Ok(bytes)
}

/// Object key of an attachment inside the shared bucket.
pub(crate) fn storage_key(event_id: Uuid, attachment_id: Uuid) -> String {
    format!("memory/{}/{}", event_id.simple(), attachment_id.simple())
}

/// Values needed to insert a pending attachment row.
pub(crate) struct PendingAttachment<'a> {
    pub(crate) event_id: Uuid,
    pub(crate) id: Uuid,
    pub(crate) file_name: &'a str,
    pub(crate) content_type: &'a str,
    pub(crate) size_bytes: i64,
    pub(crate) storage_key: &'a str,
    pub(crate) created_at: DateTime<Utc>,
}

/// Inserts a pending e_brain attachment row.
///
/// # Errors
///
/// Returns [`AppError::Database`] when the insert fails.
pub(crate) async fn insert_pending(
    pool: &SqlitePool,
    attachment: PendingAttachment<'_>,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO memory_attachments (id, memory_event_id, file_name, content_type, \
         size_bytes, storage_key, owner, status, created_at) \
         VALUES (?, ?, ?, ?, ?, ?, 'e_brain', 'pending', ?)",
    )
    .bind(attachment.id)
    .bind(attachment.event_id)
    .bind(attachment.file_name)
    .bind(attachment.content_type)
    .bind(attachment.size_bytes)
    .bind(attachment.storage_key)
    .bind(attachment.created_at)
    .execute(pool)
    .await?;

    Ok(())
}

/// Sums the bytes of ready e_brain attachments for an event.
///
/// # Errors
///
/// Returns [`AppError::Database`] when the query fails.
pub(crate) async fn ready_usage(pool: &SqlitePool, event_id: Uuid) -> Result<i64, AppError> {
    let bytes: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(size_bytes), 0) FROM memory_attachments \
         WHERE memory_event_id = ? AND owner = 'e_brain' AND status = 'ready'",
    )
    .bind(event_id)
    .fetch_one(pool)
    .await?;

    Ok(bytes)
}

/// Marks a pending attachment as ready with its actual size.
///
/// # Errors
///
/// Returns [`AppError::Database`] when the update fails.
pub(crate) async fn mark_ready(
    pool: &SqlitePool,
    attachment_id: Uuid,
    size_bytes: i64,
) -> Result<(), AppError> {
    sqlx::query("UPDATE memory_attachments SET size_bytes = ?, status = 'ready' WHERE id = ?")
        .bind(size_bytes)
        .bind(attachment_id)
        .execute(pool)
        .await?;

    Ok(())
}

/// Finalizes an imported attachment and enforces the per-event total limit.
///
/// # Errors
///
/// Returns [`AppError::BadRequest`] when the total limit would be exceeded and
/// [`AppError::Database`] when the transaction fails.
pub(crate) async fn finalize_ready(
    pool: &SqlitePool,
    event_id: Uuid,
    attachment_id: Uuid,
    file_name: &str,
    content_type: &str,
    size_bytes: i64,
) -> Result<(), AppError> {
    let mut transaction = pool.begin().await?;
    let ready_bytes: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(size_bytes), 0) FROM memory_attachments \
         WHERE memory_event_id = ? AND owner = 'e_brain' AND status = 'ready' AND id != ?",
    )
    .bind(event_id)
    .bind(attachment_id)
    .fetch_one(&mut *transaction)
    .await?;

    if ready_bytes + size_bytes > MAX_TOTAL_BYTES_PER_EVENT {
        return Err(AppError::BadRequest(
            "attachments would exceed the 100 MiB total limit".to_owned(),
        ));
    }

    sqlx::query(
        "UPDATE memory_attachments SET file_name = ?, content_type = ?, size_bytes = ?, \
         status = 'ready' WHERE id = ?",
    )
    .bind(file_name)
    .bind(content_type)
    .bind(size_bytes)
    .bind(attachment_id)
    .execute(&mut *transaction)
    .await?;

    transaction.commit().await?;

    Ok(())
}

/// Deletes an attachment row by id.
///
/// # Errors
///
/// Returns [`AppError::Database`] when the delete fails.
pub(crate) async fn delete_row(pool: &SqlitePool, attachment_id: Uuid) -> Result<(), AppError> {
    sqlx::query("DELETE FROM memory_attachments WHERE id = ?")
        .bind(attachment_id)
        .execute(pool)
        .await?;

    Ok(())
}

/// Keeps the last path segment, strips control characters, and limits the length.
pub(crate) fn clean_file_name(raw: &str) -> Option<String> {
    let segment = raw.rsplit(['/', '\\']).next()?.trim();
    let cleaned: String = segment
        .chars()
        .filter(|character| !character.is_control())
        .collect();
    let cleaned = cleaned.trim().trim_matches('.').to_owned();
    if cleaned.is_empty() {
        return None;
    }

    Some(cleaned.chars().take(255).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_only_the_last_path_segment() {
        assert_eq!(
            clean_file_name("https://host/dir/report.pdf"),
            Some("report.pdf".to_owned())
        );
        assert_eq!(
            clean_file_name("C:\\tmp\\photo.png"),
            Some("photo.png".to_owned())
        );
    }

    #[test]
    fn strips_control_characters_and_dot_names() {
        assert_eq!(clean_file_name(".."), None);
        assert_eq!(clean_file_name("  "), None);
        assert_eq!(
            clean_file_name("bad\u{0007}name.png"),
            Some("badname.png".to_owned())
        );
    }

    #[test]
    fn limits_name_length() {
        let long = "a".repeat(300);
        let cleaned = clean_file_name(&long).expect("name survives cleanup");
        assert_eq!(cleaned.chars().count(), 255);
    }
}
