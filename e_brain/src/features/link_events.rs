//! `POST /events/{id}/children` — links existing memory events under a parent.

use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use serde::{Deserialize, Serialize};
use sqlx::SqliteConnection;
use uuid::Uuid;

use crate::shared::error::AppError;
use crate::shared::state::AppState;

/// Request body for linking children under a parent event.
#[derive(Debug, Deserialize)]
pub(crate) struct LinkChildrenRequest {
    /// Events to attach as direct children of the parent.
    pub(crate) child_ids: Vec<Uuid>,
}

/// Response body returned after linking children.
#[derive(Debug, Serialize)]
pub(crate) struct LinkChildrenResponse {
    /// Number of newly created edges; already-present edges are not counted.
    pub(crate) linked: usize,
}

/// `POST /events/{id}/children` — attaches existing events as children of `id`.
///
/// Links are all-or-nothing: a single invalid child rolls back the whole request.
/// Existing edges are ignored, so repeating the request is safe.
///
/// # Errors
///
/// Returns [`AppError::BadRequest`] for empty input, a missing event, a self-link,
/// or an edge that would close a cycle, and [`AppError::Database`] when the
/// transaction fails.
pub(crate) async fn link_children(
    State(state): State<AppState>,
    Path(parent_id): Path<Uuid>,
    Json(request): Json<LinkChildrenRequest>,
) -> Result<(StatusCode, Json<LinkChildrenResponse>), AppError> {
    if request.child_ids.is_empty() {
        return Err(AppError::BadRequest(
            "child_ids must not be empty".to_owned(),
        ));
    }

    let mut transaction = state.db.begin().await?;
    ensure_event_exists(&mut transaction, parent_id).await?;

    let mut linked = 0usize;
    for child_id in &request.child_ids {
        let child_id = *child_id;
        if child_id == parent_id {
            return Err(AppError::BadRequest(
                "an event cannot be its own parent".to_owned(),
            ));
        }
        ensure_event_exists(&mut transaction, child_id).await?;
        if would_create_cycle(&mut transaction, parent_id, child_id).await? {
            return Err(AppError::BadRequest(format!(
                "linking {child_id} under {parent_id} would create a cycle"
            )));
        }

        let result = sqlx::query(
            "INSERT OR IGNORE INTO memory_event_edges (parent_id, child_id) VALUES (?, ?)",
        )
        .bind(parent_id)
        .bind(child_id)
        .execute(&mut *transaction)
        .await?;
        linked += result.rows_affected() as usize;
    }

    transaction.commit().await?;

    Ok((StatusCode::CREATED, Json(LinkChildrenResponse { linked })))
}

/// Ensures a memory event exists, returning [`AppError::BadRequest`] otherwise.
async fn ensure_event_exists(conn: &mut SqliteConnection, id: Uuid) -> Result<(), AppError> {
    let exists: i64 = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM memory_events WHERE id = ?)")
        .bind(id)
        .fetch_one(conn)
        .await?;
    if exists == 0 {
        return Err(AppError::BadRequest(format!(
            "memory event {id} does not exist"
        )));
    }

    Ok(())
}

/// Whether adding `parent_id -> child_id` would close a cycle.
///
/// The edge closes a cycle when there is already a path from `child_id` down to
/// `parent_id`, i.e. `child_id` is an ancestor of `parent_id`.
async fn would_create_cycle(
    conn: &mut SqliteConnection,
    parent_id: Uuid,
    child_id: Uuid,
) -> Result<bool, AppError> {
    let exists: i64 = sqlx::query_scalar(
        r#"
        WITH RECURSIVE ancestors(id) AS (
            SELECT parent_id FROM memory_event_edges WHERE child_id = ?
            UNION
            SELECT edge.parent_id FROM memory_event_edges edge
                JOIN ancestors ON edge.child_id = ancestors.id
        )
        SELECT EXISTS(SELECT 1 FROM ancestors WHERE id = ?)
        "#,
    )
    .bind(parent_id)
    .bind(child_id)
    .fetch_one(conn)
    .await?;

    Ok(exists != 0)
}

#[cfg(test)]
mod tests {
    use chrono::Utc;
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

    async fn insert_event(pool: &SqlitePool) -> Uuid {
        let id = Uuid::now_v7();
        sqlx::query(
            "INSERT INTO memory_events (id, occurred_at, occurred_until, ingested_at, source, \
             source_ref, title, raw_content, payload, entity_refs) \
             VALUES (?, ?, NULL, ?, 'test', NULL, 'title', 'content', '{}', '[]')",
        )
        .bind(id)
        .bind(Utc::now())
        .bind(Utc::now())
        .execute(pool)
        .await
        .expect("event insert succeeds");

        id
    }

    async fn edge_count(pool: &SqlitePool) -> i64 {
        sqlx::query_scalar("SELECT COUNT(*) FROM memory_event_edges")
            .fetch_one(pool)
            .await
            .expect("edge count succeeds")
    }

    #[tokio::test]
    async fn links_existing_children_and_is_idempotent() {
        let pool = test_pool().await;
        let parent = insert_event(&pool).await;
        let child = insert_event(&pool).await;

        let mut transaction = pool.begin().await.expect("transaction opens");
        let mut linked = 0usize;
        for child_id in [child, child] {
            ensure_event_exists(&mut transaction, parent)
                .await
                .expect("parent exists");
            let inserted = sqlx::query(
                "INSERT OR IGNORE INTO memory_event_edges (parent_id, child_id) VALUES (?, ?)",
            )
            .bind(parent)
            .bind(child_id)
            .execute(&mut *transaction)
            .await
            .expect("edge insert succeeds");
            linked += inserted.rows_affected() as usize;
        }
        transaction.commit().await.expect("commit succeeds");

        assert_eq!(linked, 1);
        assert_eq!(edge_count(&pool).await, 1);
    }

    #[tokio::test]
    async fn detects_cycle() {
        let pool = test_pool().await;
        let a = insert_event(&pool).await;
        let b = insert_event(&pool).await;

        let mut transaction = pool.begin().await.expect("transaction opens");
        sqlx::query("INSERT INTO memory_event_edges (parent_id, child_id) VALUES (?, ?)")
            .bind(a)
            .bind(b)
            .execute(&mut *transaction)
            .await
            .expect("edge insert succeeds");

        let cycle = would_create_cycle(&mut transaction, b, a)
            .await
            .expect("cycle check succeeds");
        assert!(cycle);

        let no_cycle = would_create_cycle(&mut transaction, a, b)
            .await
            .expect("cycle check succeeds");
        assert!(!no_cycle);
        transaction.rollback().await.expect("rollback succeeds");
    }

    #[tokio::test]
    async fn rejects_missing_event() {
        let pool = test_pool().await;

        let mut transaction = pool.begin().await.expect("transaction opens");
        let error = ensure_event_exists(&mut transaction, Uuid::now_v7())
            .await
            .expect_err("missing event is rejected");

        assert!(matches!(error, AppError::BadRequest(_)));
        transaction.rollback().await.expect("rollback succeeds");
    }
}
