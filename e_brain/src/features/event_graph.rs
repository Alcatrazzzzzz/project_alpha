//! `GET /events/{id}/graph` — returns the child-parent neighbourhood of an event.

use std::collections::HashSet;

use axum::Json;
use axum::extract::{Path, Query, State};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{QueryBuilder, Sqlite, SqlitePool};
use uuid::Uuid;

use crate::shared::error::AppError;
use crate::shared::state::AppState;

/// Number of hops returned when the query does not specify depth.
const DEFAULT_DEPTH: usize = 2;
/// Upper bound accepted by the endpoint.
const MAX_DEPTH: usize = 5;

/// Query string parameters of `GET /events/{id}/graph`.
#[derive(Debug, Deserialize)]
pub(crate) struct GraphParams {
    /// Maximum number of child-parent hops around the event.
    pub(crate) depth: Option<usize>,
}

/// A memory event inside the graph.
#[derive(Debug, Serialize)]
pub(crate) struct GraphNode {
    /// Event identifier.
    pub(crate) id: Uuid,
    /// When the event happened.
    pub(crate) occurred_at: DateTime<Utc>,
    /// Producer of the event.
    pub(crate) source: String,
    /// Identifier of the event inside its producer.
    pub(crate) source_ref: Option<String>,
    /// Short human-readable title.
    pub(crate) title: String,
}

/// A directed child-parent edge.
#[derive(Debug, Serialize)]
pub(crate) struct GraphEdge {
    /// Parent event.
    pub(crate) parent_id: Uuid,
    /// Child event.
    pub(crate) child_id: Uuid,
}

/// Response body of `GET /events/{id}/graph`.
#[derive(Debug, Serialize)]
pub(crate) struct GraphResponse {
    /// Events in the neighbourhood.
    pub(crate) nodes: Vec<GraphNode>,
    /// Edges whose both endpoints are in `nodes`.
    pub(crate) edges: Vec<GraphEdge>,
}

/// `GET /events/{id}/graph?depth=...` — returns ancestors and descendants of an event.
///
/// Both directions are expanded up to `depth` hops. Only edges fully inside the
/// returned node set are included.
///
/// # Errors
///
/// Returns [`AppError::BadRequest`] for an out-of-range depth,
/// [`AppError::NotFound`] when the event does not exist, and
/// [`AppError::Database`] when a query fails.
pub(crate) async fn event_graph(
    State(state): State<AppState>,
    Path(event_id): Path<Uuid>,
    Query(params): Query<GraphParams>,
) -> Result<Json<GraphResponse>, AppError> {
    let depth = params.depth.unwrap_or(DEFAULT_DEPTH);
    if !(1..=MAX_DEPTH).contains(&depth) {
        return Err(AppError::BadRequest(format!(
            "depth must be between 1 and {MAX_DEPTH}"
        )));
    }

    let center_exists: i64 =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM memory_events WHERE id = ?)")
            .bind(event_id)
            .fetch_one(&state.db)
            .await?;
    if center_exists == 0 {
        return Err(AppError::NotFound(format!(
            "memory event {event_id} does not exist"
        )));
    }

    let ids = neighbourhood_ids(&state.db, event_id, depth).await?;
    let nodes = load_nodes(&state.db, &ids).await?;
    let edges = load_edges(&state.db, &ids).await?;

    Ok(Json(GraphResponse { nodes, edges }))
}

/// Collects the event plus its ancestors and descendants up to `depth` hops.
async fn neighbourhood_ids(
    pool: &SqlitePool,
    start: Uuid,
    depth: usize,
) -> Result<Vec<Uuid>, AppError> {
    let depth = i64::try_from(depth).unwrap_or(i64::MAX);
    let mut ids: HashSet<Uuid> = HashSet::new();
    ids.insert(start);

    let ancestors: Vec<(Uuid,)> = sqlx::query_as(
        r#"
        WITH RECURSIVE walk(id, distance) AS (
            SELECT parent_id, 1 FROM memory_event_edges WHERE child_id = ?
            UNION
            SELECT edge.parent_id, walk.distance + 1
            FROM memory_event_edges edge JOIN walk ON edge.child_id = walk.id
            WHERE walk.distance < ?
        )
        SELECT DISTINCT id FROM walk
        "#,
    )
    .bind(start)
    .bind(depth)
    .fetch_all(pool)
    .await?;

    let descendants: Vec<(Uuid,)> = sqlx::query_as(
        r#"
        WITH RECURSIVE walk(id, distance) AS (
            SELECT child_id, 1 FROM memory_event_edges WHERE parent_id = ?
            UNION
            SELECT edge.child_id, walk.distance + 1
            FROM memory_event_edges edge JOIN walk ON edge.parent_id = walk.id
            WHERE walk.distance < ?
        )
        SELECT DISTINCT id FROM walk
        "#,
    )
    .bind(start)
    .bind(depth)
    .fetch_all(pool)
    .await?;

    ids.extend(ancestors.into_iter().map(|(id,)| id));
    ids.extend(descendants.into_iter().map(|(id,)| id));

    Ok(ids.into_iter().collect())
}

/// Selected columns of a graph node row.
type NodeRow = (Uuid, DateTime<Utc>, String, Option<String>, String);

/// Loads event rows for the given identifiers.
async fn load_nodes(pool: &SqlitePool, ids: &[Uuid]) -> Result<Vec<GraphNode>, AppError> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }

    let mut builder: QueryBuilder<Sqlite> = QueryBuilder::new(
        "SELECT id, occurred_at, source, source_ref, title FROM memory_events WHERE id IN (",
    );
    {
        let mut separated = builder.separated(", ");
        for id in ids {
            separated.push_bind(*id);
        }
        separated.push_unseparated(")");
    }
    builder.push(" ORDER BY occurred_at");

    let rows: Vec<NodeRow> = builder.build_query_as().fetch_all(pool).await?;

    Ok(rows
        .into_iter()
        .map(|(id, occurred_at, source, source_ref, title)| GraphNode {
            id,
            occurred_at,
            source,
            source_ref,
            title,
        })
        .collect())
}

/// Loads edges whose parent and child are both in `ids`.
async fn load_edges(pool: &SqlitePool, ids: &[Uuid]) -> Result<Vec<GraphEdge>, AppError> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }

    let mut builder: QueryBuilder<Sqlite> = QueryBuilder::new(
        "SELECT parent_id, child_id FROM memory_event_edges WHERE parent_id IN (",
    );
    {
        let mut separated = builder.separated(", ");
        for id in ids {
            separated.push_bind(*id);
        }
        separated.push_unseparated(") AND child_id IN (");
    }
    {
        let mut separated = builder.separated(", ");
        for id in ids {
            separated.push_bind(*id);
        }
        separated.push_unseparated(")");
    }

    let rows: Vec<(Uuid, Uuid)> = builder.build_query_as().fetch_all(pool).await?;

    Ok(rows
        .into_iter()
        .map(|(parent_id, child_id)| GraphEdge {
            parent_id,
            child_id,
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use chrono::Utc;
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

    async fn insert_event(pool: &SqlitePool, title: &str) -> Uuid {
        let id = Uuid::now_v7();
        sqlx::query(
            "INSERT INTO memory_events (id, occurred_at, occurred_until, ingested_at, source, \
             source_ref, title, raw_content, payload, entity_refs) \
             VALUES (?, ?, NULL, ?, 'test', NULL, ?, 'content', '{}', '[]')",
        )
        .bind(id)
        .bind(Utc::now())
        .bind(Utc::now())
        .bind(title)
        .execute(pool)
        .await
        .expect("event insert succeeds");

        id
    }

    async fn link(pool: &SqlitePool, parent: Uuid, child: Uuid) {
        sqlx::query("INSERT INTO memory_event_edges (parent_id, child_id) VALUES (?, ?)")
            .bind(parent)
            .bind(child)
            .execute(pool)
            .await
            .expect("edge insert succeeds");
    }

    #[tokio::test]
    async fn expands_ancestors_and_descendants_by_depth() {
        let pool = test_pool().await;
        let a = insert_event(&pool, "a").await;
        let b = insert_event(&pool, "b").await;
        let c = insert_event(&pool, "c").await;
        let d = insert_event(&pool, "d").await;
        link(&pool, a, b).await;
        link(&pool, b, c).await;
        link(&pool, c, d).await;

        let shallow = neighbourhood_ids(&pool, b, 1)
            .await
            .expect("depth 1 succeeds");
        let shallow: HashSet<Uuid> = shallow.into_iter().collect();
        assert_eq!(shallow, HashSet::from([a, b, c]));

        let deep = neighbourhood_ids(&pool, b, 2)
            .await
            .expect("depth 2 succeeds");
        assert_eq!(deep.len(), 4);
        assert!(deep.contains(&d));
    }

    #[tokio::test]
    async fn loads_only_edges_inside_the_node_set() {
        let pool = test_pool().await;
        let a = insert_event(&pool, "a").await;
        let b = insert_event(&pool, "b").await;
        let c = insert_event(&pool, "c").await;
        let d = insert_event(&pool, "d").await;
        link(&pool, a, b).await;
        link(&pool, b, c).await;
        link(&pool, c, d).await;

        let ids = neighbourhood_ids(&pool, b, 1).await.expect("ids succeed");
        let edges = load_edges(&pool, &ids).await.expect("edges succeed");

        assert_eq!(edges.len(), 2);
        assert!(
            edges
                .iter()
                .any(|edge| edge.parent_id == a && edge.child_id == b)
        );
        assert!(
            edges
                .iter()
                .any(|edge| edge.parent_id == b && edge.child_id == c)
        );
    }
}
