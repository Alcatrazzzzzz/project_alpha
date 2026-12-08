//! `POST /clips` — stores a consciously clipped web page, deduplicated by URL.

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{SqliteConnection, SqlitePool};
use uuid::Uuid;

use crate::shared::clip_url::normalize_url;
use crate::shared::error::AppError;
use crate::shared::indexing::refresh_embedding;
use crate::shared::state::AppState;

/// Source name stored for every browser clip.
const CLIP_SOURCE: &str = "browser.clip";

/// Request body for `POST /clips`.
#[derive(Debug, Deserialize)]
pub(crate) struct ClipRequest {
    /// URL of the clipped tab.
    pub(crate) url: String,
    /// Canonical URL declared by the page, preferred as the dedup key.
    #[serde(default)]
    pub(crate) canonical_url: Option<String>,
    /// Short human-readable title.
    pub(crate) title: String,
    /// Original captured content; stored verbatim and never rewritten.
    pub(crate) raw_content: String,
    /// Free-form note; blank input stores no description.
    #[serde(default)]
    pub(crate) description: Option<String>,
    /// Structured page data captured by the extension.
    #[serde(default)]
    pub(crate) payload: Option<serde_json::Value>,
    /// Category of the clip; when omitted the clip has no tag.
    #[serde(default)]
    pub(crate) tag_id: Option<String>,
    /// Existing event to attach the clip under; when omitted the clip is a root.
    #[serde(default)]
    pub(crate) parent_id: Option<Uuid>,
}

/// Response body returned after a clip is stored.
#[derive(Debug, Serialize)]
pub(crate) struct ClipResponse {
    /// Identifier of the stored clip.
    pub(crate) id: Uuid,
    /// Whether an existing clip for the same URL was updated.
    pub(crate) updated: bool,
}

/// Stored clip identity plus the text needed to refresh its derived embedding.
#[derive(Debug)]
pub(crate) struct ClipOutcome {
    /// Identifier of the stored clip.
    pub(crate) id: Uuid,
    /// Whether an existing clip for the same URL was updated.
    pub(crate) updated: bool,
    /// Title stored for the clip.
    pub(crate) title: String,
    /// Original content stored for the clip; preserved on re-clip.
    pub(crate) raw_content: String,
    /// Description stored for the clip.
    pub(crate) description: Option<String>,
}

/// `POST /clips` — upserts a browser clip, then embeds it best-effort.
///
/// # Errors
///
/// Returns [`AppError::BadRequest`] for a blank title, an invalid URL, or an
/// invalid tag or parent, and [`AppError::Database`] when the clip cannot be
/// stored.
#[allow(dead_code)] // the `/clips` route is registered by the routing task
pub(crate) async fn capture_clip(
    State(state): State<AppState>,
    Json(request): Json<ClipRequest>,
) -> Result<(StatusCode, Json<ClipResponse>), AppError> {
    if request.title.trim().is_empty() {
        return Err(AppError::BadRequest("title must not be empty".to_owned()));
    }

    let source_url = request
        .canonical_url
        .as_deref()
        .map(str::trim)
        .filter(|url| !url.is_empty())
        .unwrap_or(request.url.as_str());
    let key = normalize_url(source_url)?;
    let description = normalize_description(request.description);
    let payload = request.payload.unwrap_or_else(|| json!({}));

    let outcome = persist_clip(
        &state.db,
        &key,
        &request.title,
        &request.raw_content,
        description.as_deref(),
        &payload,
        request.tag_id.as_deref(),
        request.parent_id,
        Utc::now(),
    )
    .await?;

    refresh_embedding(
        &state.db,
        &state.embedder,
        outcome.id,
        &outcome.title,
        &outcome.raw_content,
        outcome.description.as_deref(),
    )
    .await;

    let status = if outcome.updated {
        StatusCode::OK
    } else {
        StatusCode::CREATED
    };

    Ok((
        status,
        Json(ClipResponse {
            id: outcome.id,
            updated: outcome.updated,
        }),
    ))
}

/// Trims the description and treats a blank one as absent.
fn normalize_description(raw: Option<String>) -> Option<String> {
    raw.map(|text| text.trim().to_owned())
        .filter(|text| !text.is_empty())
}

/// Inserts a new clip or updates the existing one for `key`, in one transaction.
///
/// Re-clipping keeps the originally captured `raw_content`; only `title`,
/// `description`, `tag_id`, `payload`, the parent edge, and the derived FTS row
/// are refreshed.
///
/// # Errors
///
/// Returns [`AppError::BadRequest`] when the tag or parent does not exist, the
/// parent is the clip itself, or the parent is a descendant of the clip, and
/// [`AppError::Database`] when a query fails. Every failure rolls the
/// transaction back, so a rejected re-clip leaves the stored clip and its old
/// parent edge untouched.
#[allow(clippy::too_many_arguments)] // the seam signature is fixed by the task interface
pub(crate) async fn persist_clip(
    pool: &SqlitePool,
    key: &str,
    title: &str,
    raw_content: &str,
    description: Option<&str>,
    payload: &serde_json::Value,
    tag_id: Option<&str>,
    parent_id: Option<Uuid>,
    now: DateTime<Utc>,
) -> Result<ClipOutcome, AppError> {
    let mut transaction = pool.begin().await?;
    if let Some(tag_id) = tag_id {
        ensure_tag_exists(&mut transaction, tag_id).await?;
    }

    let existing: Option<(Uuid, String, String)> = sqlx::query_as(
        "SELECT id, raw_content, entity_refs FROM memory_events \
         WHERE source = ? AND source_ref = ?",
    )
    .bind(CLIP_SOURCE)
    .bind(key)
    .fetch_optional(&mut *transaction)
    .await?;

    let outcome = match existing {
        Some((id, stored_content, entity_refs_json)) => {
            update_clip(
                &mut transaction,
                id,
                title,
                description,
                payload,
                tag_id,
                parent_id,
                &stored_content,
                &entity_refs_json,
            )
            .await?;

            ClipOutcome {
                id,
                updated: true,
                title: title.to_owned(),
                raw_content: stored_content,
                description: description.map(str::to_owned),
            }
        }
        None => {
            let id = Uuid::now_v7();
            sqlx::query(
                r#"
                INSERT INTO memory_events (
                    id, occurred_at, occurred_until, ingested_at,
                    source, source_ref, title, raw_content, description, payload,
                    entity_refs, tag_id
                )
                VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, '[]', ?)
                "#,
            )
            .bind(id)
            .bind(now)
            .bind(now)
            .bind(CLIP_SOURCE)
            .bind(key)
            .bind(title)
            .bind(raw_content)
            .bind(description)
            .bind(payload)
            .bind(tag_id)
            .execute(&mut *transaction)
            .await?;

            insert_fts_row(
                &mut transaction,
                id,
                title,
                raw_content,
                "",
                description.unwrap_or(""),
            )
            .await?;

            if let Some(parent_id) = parent_id {
                ensure_event_exists(&mut transaction, parent_id).await?;
                insert_edge(&mut transaction, parent_id, id).await?;
            }

            ClipOutcome {
                id,
                updated: false,
                title: title.to_owned(),
                raw_content: raw_content.to_owned(),
                description: description.map(str::to_owned),
            }
        }
    };

    transaction.commit().await?;

    Ok(outcome)
}

/// Updates the mutable clip columns and rebuilds its FTS row and parent edge.
///
/// `stored_content` is the originally captured text and is re-indexed as-is;
/// `entity_refs_json` is the event's stored entity reference array.
///
/// # Errors
///
/// Returns [`AppError::BadRequest`] when the parent does not exist, is the clip
/// itself, or is a descendant of the clip, and [`AppError::Database`] when a
/// query fails.
#[allow(clippy::too_many_arguments)] // groups one row's mutable fields; a struct would only rename them
async fn update_clip(
    conn: &mut SqliteConnection,
    id: Uuid,
    title: &str,
    description: Option<&str>,
    payload: &serde_json::Value,
    tag_id: Option<&str>,
    parent_id: Option<Uuid>,
    stored_content: &str,
    entity_refs_json: &str,
) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE memory_events SET title = ?, description = ?, tag_id = ?, payload = ? WHERE id = ?",
    )
    .bind(title)
    .bind(description)
    .bind(tag_id)
    .bind(payload)
    .bind(id)
    .execute(&mut *conn)
    .await?;

    sqlx::query("DELETE FROM memory_events_fts WHERE event_id = ?")
        .bind(id.hyphenated().to_string())
        .execute(&mut *conn)
        .await?;
    let entity_refs: Vec<String> = serde_json::from_str(entity_refs_json)?;
    insert_fts_row(
        conn,
        id,
        title,
        stored_content,
        &entity_refs.join(" "),
        description.unwrap_or(""),
    )
    .await?;

    sqlx::query("DELETE FROM memory_event_edges WHERE child_id = ?")
        .bind(id)
        .execute(&mut *conn)
        .await?;

    if let Some(parent_id) = parent_id {
        if parent_id == id {
            return Err(AppError::BadRequest(
                "a clip cannot be its own parent".to_owned(),
            ));
        }
        ensure_event_exists(conn, parent_id).await?;
        if is_descendant(conn, id, parent_id).await? {
            return Err(AppError::BadRequest(format!(
                "parenting the clip under {parent_id} would create a cycle"
            )));
        }
        insert_edge(conn, parent_id, id).await?;
    }

    Ok(())
}

/// Inserts one FTS row for a clip.
async fn insert_fts_row(
    conn: &mut SqliteConnection,
    id: Uuid,
    title: &str,
    raw_content: &str,
    entity_refs: &str,
    description: &str,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO memory_events_fts (event_id, title, raw_content, entity_refs, description) \
         VALUES (?, ?, ?, ?, ?)",
    )
    .bind(id.hyphenated().to_string())
    .bind(title)
    .bind(raw_content)
    .bind(entity_refs)
    .bind(description)
    .execute(&mut *conn)
    .await?;

    Ok(())
}

/// Inserts the `parent_id -> child_id` edge.
async fn insert_edge(
    conn: &mut SqliteConnection,
    parent_id: Uuid,
    child_id: Uuid,
) -> Result<(), AppError> {
    sqlx::query("INSERT INTO memory_event_edges (parent_id, child_id) VALUES (?, ?)")
        .bind(parent_id)
        .bind(child_id)
        .execute(&mut *conn)
        .await?;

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

/// Ensures a memory event exists, returning [`AppError::BadRequest`] otherwise.
async fn ensure_event_exists(conn: &mut SqliteConnection, id: Uuid) -> Result<(), AppError> {
    let exists: i64 = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM memory_events WHERE id = ?)")
        .bind(id)
        .fetch_one(conn)
        .await?;
    if exists == 0 {
        return Err(AppError::BadRequest(format!(
            "parent event {id} does not exist"
        )));
    }

    Ok(())
}

/// Whether `candidate` is a descendant of `id` in the parent/child graph.
///
/// Used to reject a proposed parent that would close a cycle: a clip cannot be
/// attached under an event that already sits below it.
async fn is_descendant(
    conn: &mut SqliteConnection,
    id: Uuid,
    candidate: Uuid,
) -> Result<bool, AppError> {
    let exists: i64 = sqlx::query_scalar(
        r#"
        WITH RECURSIVE descendants(id) AS (
            SELECT child_id FROM memory_event_edges WHERE parent_id = ?
            UNION
            SELECT edge.child_id FROM memory_event_edges edge
                JOIN descendants ON edge.parent_id = descendants.id
        )
        SELECT EXISTS(SELECT 1 FROM descendants WHERE id = ?)
        "#,
    )
    .bind(id)
    .bind(candidate)
    .fetch_one(conn)
    .await?;

    Ok(exists != 0)
}

#[cfg(test)]
mod tests {
    use chrono::Utc;
    use serde_json::{Value, json};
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

    async fn clip_count(pool: &SqlitePool, key: &str) -> i64 {
        sqlx::query_scalar(
            "SELECT COUNT(*) FROM memory_events WHERE source = 'browser.clip' AND source_ref = ?",
        )
        .bind(key)
        .fetch_one(pool)
        .await
        .expect("clip count succeeds")
    }

    async fn clip_parents(pool: &SqlitePool, child: Uuid) -> Vec<Uuid> {
        sqlx::query_scalar(
            "SELECT parent_id FROM memory_event_edges WHERE child_id = ? ORDER BY parent_id",
        )
        .bind(child)
        .fetch_all(pool)
        .await
        .expect("parent lookup succeeds")
    }

    async fn stored_title(pool: &SqlitePool, id: Uuid) -> String {
        sqlx::query_scalar("SELECT title FROM memory_events WHERE id = ?")
            .bind(id)
            .fetch_one(pool)
            .await
            .expect("title lookup succeeds")
    }

    async fn fts_hits(pool: &SqlitePool, term: &str) -> i64 {
        sqlx::query_scalar("SELECT COUNT(*) FROM memory_events_fts WHERE memory_events_fts MATCH ?")
            .bind(format!("\"{term}\""))
            .fetch_one(pool)
            .await
            .expect("fts count succeeds")
    }

    #[tokio::test]
    async fn inserts_new_clip_with_tag_and_parent() {
        let pool = test_pool().await;
        let parent = insert_parent(&pool).await;

        let outcome = persist_clip(
            &pool,
            "https://a.com/x",
            "T",
            "R",
            Some("note"),
            &json!({"url": "https://a.com/x"}),
            Some("link"),
            Some(parent),
            Utc::now(),
        )
        .await
        .expect("clip inserts");

        assert!(!outcome.updated);
        assert_eq!(clip_count(&pool, "https://a.com/x").await, 1);

        let (source, tag_id): (String, Option<String>) =
            sqlx::query_as("SELECT source, tag_id FROM memory_events WHERE id = ?")
                .bind(outcome.id)
                .fetch_one(&pool)
                .await
                .expect("stored clip lookup succeeds");
        assert_eq!(source, "browser.clip");
        assert_eq!(tag_id.as_deref(), Some("link"));

        assert_eq!(clip_parents(&pool, outcome.id).await, vec![parent]);
        assert_eq!(fts_hits(&pool, "T").await, 1);
    }

    #[tokio::test]
    async fn reclip_updates_and_preserves_raw_content() {
        let pool = test_pool().await;
        let key = "https://a.com/x";
        let first = persist_clip(
            &pool,
            key,
            "First",
            "original text",
            None,
            &json!({}),
            Some("link"),
            None,
            Utc::now(),
        )
        .await
        .expect("first clip inserts");

        let second = persist_clip(
            &pool,
            key,
            "Second",
            "rewritten text",
            Some("note"),
            &json!({"version": 2}),
            None,
            None,
            Utc::now(),
        )
        .await
        .expect("second clip updates");

        assert!(second.updated);
        assert_eq!(second.id, first.id);
        assert_eq!(second.raw_content, "original text");
        assert_eq!(clip_count(&pool, key).await, 1);

        let (title, raw_content, description, tag_id, payload): (
            String,
            String,
            Option<String>,
            Option<String>,
            Value,
        ) = sqlx::query_as(
            "SELECT title, raw_content, description, tag_id, payload FROM memory_events WHERE id = ?",
        )
        .bind(first.id)
        .fetch_one(&pool)
        .await
        .expect("stored clip lookup succeeds");
        assert_eq!(title, "Second");
        assert_eq!(raw_content, "original text");
        assert_eq!(description.as_deref(), Some("note"));
        assert_eq!(tag_id, None);
        assert_eq!(payload, json!({"version": 2}));

        assert_eq!(fts_hits(&pool, "Second").await, 1);
        assert_eq!(fts_hits(&pool, "original").await, 1);
        assert_eq!(fts_hits(&pool, "rewritten").await, 0);
    }

    #[tokio::test]
    async fn reclip_replaces_then_removes_parent() {
        let pool = test_pool().await;
        let key = "https://a.com/x";
        let first_parent = insert_parent(&pool).await;
        let second_parent = insert_parent(&pool).await;

        let first = persist_clip(
            &pool,
            key,
            "T",
            "R",
            None,
            &json!({}),
            Some("link"),
            Some(first_parent),
            Utc::now(),
        )
        .await
        .expect("clip inserts");
        assert_eq!(clip_parents(&pool, first.id).await, vec![first_parent]);

        persist_clip(
            &pool,
            key,
            "T",
            "R",
            None,
            &json!({}),
            Some("link"),
            Some(second_parent),
            Utc::now(),
        )
        .await
        .expect("reclip moves the parent");
        assert_eq!(clip_parents(&pool, first.id).await, vec![second_parent]);

        persist_clip(
            &pool,
            key,
            "T",
            "R",
            None,
            &json!({}),
            Some("link"),
            None,
            Utc::now(),
        )
        .await
        .expect("reclip removes the parent");
        assert!(clip_parents(&pool, first.id).await.is_empty());
    }

    #[tokio::test]
    async fn rejects_missing_self_and_cyclic_parent() {
        let pool = test_pool().await;
        let now = Utc::now();

        let error = persist_clip(
            &pool,
            "https://missing.com/x",
            "T",
            "R",
            None,
            &json!({}),
            Some("link"),
            Some(Uuid::now_v7()),
            now,
        )
        .await
        .expect_err("missing parent is rejected");
        assert!(matches!(error, AppError::BadRequest(_)));
        assert_eq!(clip_count(&pool, "https://missing.com/x").await, 0);

        let clip = persist_clip(
            &pool,
            "https://self.com/x",
            "T",
            "R",
            None,
            &json!({}),
            Some("link"),
            None,
            now,
        )
        .await
        .expect("clip inserts");
        let error = persist_clip(
            &pool,
            "https://self.com/x",
            "Changed",
            "R",
            None,
            &json!({}),
            Some("link"),
            Some(clip.id),
            now,
        )
        .await
        .expect_err("self parent is rejected");
        assert!(matches!(error, AppError::BadRequest(_)));
        assert_eq!(stored_title(&pool, clip.id).await, "T");

        let ancestor = persist_clip(
            &pool,
            "https://ancestor.com/x",
            "Ancestor",
            "R",
            None,
            &json!({}),
            Some("link"),
            None,
            now,
        )
        .await
        .expect("ancestor clip inserts");
        let descendant = persist_clip(
            &pool,
            "https://descendant.com/x",
            "Descendant",
            "R",
            None,
            &json!({}),
            Some("link"),
            Some(ancestor.id),
            now,
        )
        .await
        .expect("descendant clip inserts");
        assert_eq!(clip_parents(&pool, descendant.id).await, vec![ancestor.id]);

        let error = persist_clip(
            &pool,
            "https://ancestor.com/x",
            "Changed",
            "R",
            None,
            &json!({}),
            Some("link"),
            Some(descendant.id),
            now,
        )
        .await
        .expect_err("cyclic parent is rejected");
        assert!(matches!(error, AppError::BadRequest(_)));
        assert!(clip_parents(&pool, ancestor.id).await.is_empty());
        assert_eq!(clip_parents(&pool, descendant.id).await, vec![ancestor.id]);
        assert_eq!(stored_title(&pool, ancestor.id).await, "Ancestor");
    }
}
