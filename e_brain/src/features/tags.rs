//! Tag vocabulary of memory events: `GET /tags` and `POST /tags`.

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use uuid::Uuid;

use crate::shared::error::AppError;
use crate::shared::models::MemoryTag;
use crate::shared::state::AppState;

/// Maximum accepted tag name length.
const MAX_TAG_NAME_LEN: usize = 64;

/// A tag together with the number of events using it.
#[derive(Debug, Serialize)]
pub(crate) struct TagSummary {
    /// Preset slug or a generated UUID.
    pub(crate) id: String,
    /// Display name.
    pub(crate) name: String,
    /// Hex color in `#rrggbb` form.
    pub(crate) color: String,
    /// Whether the tag is a seeded scheduler preset.
    pub(crate) preset: bool,
    /// Number of events tagged with this tag.
    pub(crate) event_count: i64,
}

/// Request body for creating a custom tag.
#[derive(Debug, Deserialize)]
pub(crate) struct CreateTagRequest {
    /// Display name, unique ignoring case.
    pub(crate) name: String,
    /// Hex color in `#rrggbb` form.
    pub(crate) color: String,
}

/// `GET /tags` — all tags with their event counts, presets first.
///
/// # Errors
///
/// Returns [`AppError::Database`] when the query fails.
pub(crate) async fn list_tags(
    State(state): State<AppState>,
) -> Result<Json<Vec<TagSummary>>, AppError> {
    Ok(Json(load_tags(&state.db).await?))
}

/// `POST /tags` — creates a custom tag.
///
/// # Errors
///
/// Returns [`AppError::BadRequest`] for an empty or too long name, a malformed
/// color, or a name that already exists ignoring case, and [`AppError::Database`]
/// when the insert fails.
pub(crate) async fn create_tag(
    State(state): State<AppState>,
    Json(request): Json<CreateTagRequest>,
) -> Result<(StatusCode, Json<MemoryTag>), AppError> {
    let tag = insert_tag(&state.db, &request.name, &request.color).await?;

    Ok((StatusCode::CREATED, Json(tag)))
}

/// Loads every tag with its event count.
async fn load_tags(pool: &SqlitePool) -> Result<Vec<TagSummary>, AppError> {
    let rows: Vec<(String, String, String, i64, i64)> = sqlx::query_as(
        "SELECT tag.id, tag.name, tag.color, tag.preset, COUNT(event.id) \
         FROM memory_tags tag \
         LEFT JOIN memory_events event ON event.tag_id = tag.id \
         GROUP BY tag.id \
         ORDER BY tag.preset DESC, tag.name",
    )
    .fetch_all(pool)
    .await?;

    Ok(rows
        .into_iter()
        .map(|(id, name, color, preset, event_count)| TagSummary {
            id,
            name,
            color,
            preset: preset != 0,
            event_count,
        })
        .collect())
}

/// Validates and stores a custom tag.
async fn insert_tag(
    pool: &SqlitePool,
    raw_name: &str,
    raw_color: &str,
) -> Result<MemoryTag, AppError> {
    let name = raw_name.trim();
    if name.is_empty() {
        return Err(AppError::BadRequest(
            "tag name must not be empty".to_owned(),
        ));
    }
    if name.chars().count() > MAX_TAG_NAME_LEN {
        return Err(AppError::BadRequest(format!(
            "tag name must be at most {MAX_TAG_NAME_LEN} characters"
        )));
    }
    let color = normalize_color(raw_color)?;

    let exists: i64 = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM memory_tags WHERE name COLLATE NOCASE = ?)",
    )
    .bind(name)
    .fetch_one(pool)
    .await?;
    if exists != 0 {
        return Err(AppError::BadRequest(format!("tag `{name}` already exists")));
    }

    let tag = MemoryTag {
        id: Uuid::now_v7().to_string(),
        name: name.to_owned(),
        color,
        preset: false,
    };
    sqlx::query("INSERT INTO memory_tags (id, name, color, preset) VALUES (?, ?, ?, 0)")
        .bind(&tag.id)
        .bind(&tag.name)
        .bind(&tag.color)
        .execute(pool)
        .await?;

    Ok(tag)
}

/// Normalizes a hex color to lowercase, rejecting anything but `#rrggbb`.
fn normalize_color(raw: &str) -> Result<String, AppError> {
    let color = raw.trim().to_ascii_lowercase();
    let valid = color.len() == 7
        && color.starts_with('#')
        && color[1..].bytes().all(|byte| byte.is_ascii_hexdigit());
    if !valid {
        return Err(AppError::BadRequest(
            "color must be a hex string like #d97757".to_owned(),
        ));
    }

    Ok(color)
}

#[cfg(test)]
mod tests {
    use chrono::Utc;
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

    async fn insert_event(pool: &SqlitePool, tag_id: Option<&str>) -> Uuid {
        let id = Uuid::now_v7();
        sqlx::query(
            "INSERT INTO memory_events (id, occurred_at, occurred_until, ingested_at, source, \
             source_ref, title, raw_content, payload, entity_refs, tag_id) \
             VALUES (?, ?, NULL, ?, 'test', NULL, 'title', 'content', '{}', '[]', ?)",
        )
        .bind(id)
        .bind(Utc::now())
        .bind(Utc::now())
        .bind(tag_id)
        .execute(pool)
        .await
        .expect("event insert succeeds");

        id
    }

    #[tokio::test]
    async fn lists_presets_with_event_counts() {
        let pool = test_pool().await;
        insert_event(&pool, Some("task")).await;
        insert_event(&pool, Some("task")).await;
        insert_event(&pool, None).await;

        let tags = load_tags(&pool).await.expect("tags load");

        assert_eq!(tags.len(), 4);
        let task = tags
            .iter()
            .find(|tag| tag.id == "task")
            .expect("task preset exists");
        assert_eq!(task.event_count, 2);
        assert!(task.preset);
        assert_eq!(task.color, "#d97757");
    }

    #[tokio::test]
    async fn creates_custom_tag_with_normalized_color() {
        let pool = test_pool().await;

        let tag = insert_tag(&pool, "  Milestone  ", "#C9A227")
            .await
            .expect("custom tag is created");

        assert_eq!(tag.name, "Milestone");
        assert_eq!(tag.color, "#c9a227");
        assert!(!tag.preset);
        assert_eq!(load_tags(&pool).await.expect("tags load").len(), 5);
    }

    #[tokio::test]
    async fn rejects_duplicate_name_ignoring_case() {
        let pool = test_pool().await;
        insert_tag(&pool, "Milestone", "#c9a227")
            .await
            .expect("first tag is created");

        let error = insert_tag(&pool, "milestone", "#5b8cc7")
            .await
            .expect_err("duplicate is rejected");

        assert!(matches!(error, AppError::BadRequest(_)));
    }

    #[test]
    fn rejects_malformed_color() {
        assert!(matches!(
            normalize_color("c9a227"),
            Err(AppError::BadRequest(_))
        ));
        assert!(matches!(
            normalize_color("#c9a22"),
            Err(AppError::BadRequest(_))
        ));
        assert!(matches!(
            normalize_color("#c9a22g"),
            Err(AppError::BadRequest(_))
        ));
    }

    #[tokio::test]
    async fn rejects_empty_and_too_long_names() {
        let pool = test_pool().await;

        let empty = insert_tag(&pool, "   ", "#c9a227")
            .await
            .expect_err("empty name is rejected");
        let long = insert_tag(&pool, &"x".repeat(MAX_TAG_NAME_LEN + 1), "#c9a227")
            .await
            .expect_err("too long name is rejected");

        assert!(matches!(empty, AppError::BadRequest(_)));
        assert!(matches!(long, AppError::BadRequest(_)));
    }
}
