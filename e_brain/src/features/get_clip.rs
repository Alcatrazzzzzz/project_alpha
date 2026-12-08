//! `GET /clips` — loads one stored browser clip by its URL.

use axum::Json;
use axum::extract::{Query, State};
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use uuid::Uuid;

use crate::shared::clip_url::normalize_url;
use crate::shared::error::AppError;
use crate::shared::state::AppState;

/// Source name stored for every browser clip.
const CLIP_SOURCE: &str = "browser.clip";

/// Query string for `GET /clips`.
#[derive(Debug, Deserialize)]
pub(crate) struct ClipQuery {
    /// URL of the clipped tab as the extension captured it.
    pub(crate) url: String,
    /// Canonical URL declared by the page; preferred as the lookup key.
    #[serde(default)]
    pub(crate) canonical_url: Option<String>,
}

/// Stored clip returned by `GET /clips`.
#[derive(Debug, Serialize)]
pub(crate) struct ClipView {
    /// Identifier of the stored clip.
    pub(crate) id: Uuid,
    /// Short human-readable title.
    pub(crate) title: String,
    /// Original captured content; stored verbatim and never rewritten.
    pub(crate) raw_content: String,
    /// Free-form note, or `None` when the clip has none.
    pub(crate) description: Option<String>,
    /// Structured page data captured by the extension.
    pub(crate) payload: serde_json::Value,
    /// Category of the clip, or `None` when it is untagged.
    pub(crate) tag_id: Option<String>,
    /// Event the clip sits under, or `None` when it is a root.
    pub(crate) parent_id: Option<Uuid>,
}

/// Selected columns of a stored clip.
#[derive(Debug, sqlx::FromRow)]
struct ClipRow {
    id: Uuid,
    title: String,
    raw_content: String,
    description: Option<String>,
    payload: serde_json::Value,
    tag_id: Option<String>,
}

/// `GET /clips` — the stored clip for a URL.
///
/// The lookup key is the canonical URL when the caller supplies one, otherwise
/// the raw URL; both are normalized the same way `POST /clips` normalizes them,
/// so a clip is found regardless of tracking parameters or fragments.
///
/// # Errors
///
/// Returns [`AppError::BadRequest`] when the URL is blank, is not `http`/`https`,
/// or cannot be parsed, and [`AppError::NotFound`] when no clip is stored for it.
/// Returns [`AppError::Database`] when the query fails.
pub(crate) async fn get_clip(
    State(state): State<AppState>,
    Query(query): Query<ClipQuery>,
) -> Result<Json<ClipView>, AppError> {
    let source_url = query
        .canonical_url
        .as_deref()
        .map(str::trim)
        .filter(|url| !url.is_empty())
        .unwrap_or(query.url.as_str());
    let key = normalize_url(source_url)?;

    Ok(Json(load_clip(&state.db, &key).await?))
}

/// Loads the clip stored under the normalized `key`, with its parent.
///
/// # Errors
///
/// Returns [`AppError::NotFound`] when no `browser.clip` event has `key` as its
/// source reference, and [`AppError::Database`] when a query fails.
pub(crate) async fn load_clip(pool: &SqlitePool, key: &str) -> Result<ClipView, AppError> {
    let row: Option<ClipRow> = sqlx::query_as(
        "SELECT id, title, raw_content, description, payload, tag_id FROM memory_events \
         WHERE source = ? AND source_ref = ?",
    )
    .bind(CLIP_SOURCE)
    .bind(key)
    .fetch_optional(pool)
    .await?;

    let row =
        row.ok_or_else(|| AppError::NotFound(format!("browser clip {key} does not exist")))?;

    let parent_id: Option<Option<Uuid>> =
        sqlx::query_scalar("SELECT parent_id FROM memory_event_edges WHERE child_id = ? LIMIT 1")
            .bind(row.id)
            .fetch_optional(pool)
            .await?;

    Ok(ClipView {
        id: row.id,
        title: row.title,
        raw_content: row.raw_content,
        description: row.description,
        payload: row.payload,
        tag_id: row.tag_id,
        parent_id: parent_id.flatten(),
    })
}

#[cfg(test)]
mod tests {
    use chrono::Utc;
    use serde_json::json;
    use sqlx::SqlitePool;
    use sqlx::sqlite::SqlitePoolOptions;
    use uuid::Uuid;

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

    async fn insert_parent(pool: &SqlitePool) -> Uuid {
        let id = Uuid::now_v7();
        sqlx::query(
            "INSERT INTO memory_events (id, occurred_at, occurred_until, ingested_at, source, \
             source_ref, title, raw_content, payload, entity_refs) \
             VALUES (?, ?, NULL, ?, 'test', NULL, 'parent', 'parent content', '{}', '[]')",
        )
        .bind(id)
        .bind(Utc::now())
        .bind(Utc::now())
        .execute(pool)
        .await
        .expect("parent insert succeeds");

        id
    }

    async fn insert_clip(pool: &SqlitePool, source: &str, key: &str) -> Uuid {
        let id = Uuid::now_v7();
        sqlx::query(
            "INSERT INTO memory_events (id, occurred_at, occurred_until, ingested_at, source, \
             source_ref, title, raw_content, description, payload, entity_refs, tag_id) \
             VALUES (?, ?, NULL, ?, ?, ?, 'Clip title', 'Clip body', 'free note', ?, '[]', 'link')",
        )
        .bind(id)
        .bind(Utc::now())
        .bind(Utc::now())
        .bind(source)
        .bind(key)
        .bind(json!({ "kind": "page" }))
        .execute(pool)
        .await
        .expect("clip insert succeeds");

        id
    }

    #[tokio::test]
    async fn returns_existing_clip_with_parent() {
        let pool = test_pool().await;
        let key = "https://a.com/x";
        let parent = insert_parent(&pool).await;
        let clip = insert_clip(&pool, "browser.clip", key).await;
        sqlx::query("INSERT INTO memory_event_edges (parent_id, child_id) VALUES (?, ?)")
            .bind(parent)
            .bind(clip)
            .execute(&pool)
            .await
            .expect("edge insert succeeds");

        let view = load_clip(&pool, key).await.expect("clip loads");

        assert_eq!(view.id, clip);
        assert_eq!(view.title, "Clip title");
        assert_eq!(view.raw_content, "Clip body");
        assert_eq!(view.description.as_deref(), Some("free note"));
        assert_eq!(view.payload, json!({ "kind": "page" }));
        assert_eq!(view.tag_id.as_deref(), Some("link"));
        assert_eq!(view.parent_id, Some(parent));
    }

    #[tokio::test]
    async fn missing_clip_is_not_found() {
        let pool = test_pool().await;

        let error = load_clip(&pool, "https://missing.com/x")
            .await
            .expect_err("missing clip is rejected");

        assert!(matches!(error, AppError::NotFound(_)));
    }

    #[tokio::test]
    async fn ignores_other_sources() {
        let pool = test_pool().await;
        let key = "https://a.com/x";
        insert_clip(&pool, "test", key).await;

        let error = load_clip(&pool, key)
            .await
            .expect_err("other sources are ignored");

        assert!(matches!(error, AppError::NotFound(_)));
    }
}
