//! `GET /graph` — the whole memory graph shown by the timeline UI.

use axum::Json;
use axum::extract::{Query, State};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{QueryBuilder, Sqlite, SqlitePool};
use uuid::Uuid;

use crate::shared::error::AppError;
use crate::shared::models::MemoryTag;
use crate::shared::state::AppState;

/// Number of nodes returned when the query does not specify a limit.
const DEFAULT_LIMIT: usize = 5000;
/// Upper bound accepted by the endpoint.
const MAX_LIMIT: usize = 10000;

/// Query string parameters of `GET /graph`.
#[derive(Debug, Deserialize)]
pub(crate) struct GraphParams {
    /// Inclusive lower bound of `occurred_at`.
    pub(crate) from: Option<DateTime<Utc>>,
    /// Inclusive upper bound of `occurred_at`.
    pub(crate) to: Option<DateTime<Utc>>,
    /// Maximum number of nodes.
    pub(crate) limit: Option<usize>,
}

/// A memory event inside the graph.
#[derive(Debug, Serialize)]
pub(crate) struct GraphNode {
    /// Event identifier.
    pub(crate) id: Uuid,
    /// When the event happened.
    pub(crate) occurred_at: DateTime<Utc>,
    /// When the event stopped happening, if it is a range.
    pub(crate) occurred_until: Option<DateTime<Utc>>,
    /// Producer of the event.
    pub(crate) source: String,
    /// Short human-readable title.
    pub(crate) title: String,
    /// References to entities this event belongs to.
    pub(crate) entity_refs: Vec<String>,
    /// Category of the event, or `None` when it is untagged.
    pub(crate) tag: Option<MemoryTag>,
}

/// A directed child-parent edge.
#[derive(Debug, Serialize)]
pub(crate) struct GraphEdge {
    /// Parent event.
    pub(crate) parent_id: Uuid,
    /// Child event.
    pub(crate) child_id: Uuid,
}

/// Time span of the whole store, used by the timeline scrubber.
#[derive(Debug, Serialize)]
pub(crate) struct GraphRange {
    /// Earliest `occurred_at` in the store, if any.
    pub(crate) min: Option<DateTime<Utc>>,
    /// Latest `occurred_at` in the store, if any.
    pub(crate) max: Option<DateTime<Utc>>,
}

/// Response body of `GET /graph`.
#[derive(Debug, Serialize)]
pub(crate) struct GraphResponse {
    /// Events in the requested range, ordered by `occurred_at`.
    pub(crate) nodes: Vec<GraphNode>,
    /// Edges whose both endpoints are in `nodes`.
    pub(crate) edges: Vec<GraphEdge>,
    /// Time span of the whole store, not of the filtered result.
    pub(crate) range: GraphRange,
    /// Whether the limit cut the result.
    pub(crate) truncated: bool,
}

/// Selected columns of a graph node row joined with its tag.
#[derive(Debug, sqlx::FromRow)]
struct NodeRow {
    id: Uuid,
    occurred_at: DateTime<Utc>,
    occurred_until: Option<DateTime<Utc>>,
    source: String,
    title: String,
    entity_refs: String,
    tag_id: Option<String>,
    tag_name: Option<String>,
    tag_color: Option<String>,
    tag_preset: Option<i64>,
}

impl NodeRow {
    /// Parses embedded JSON and joins the optional tag.
    fn into_node(self) -> Result<GraphNode, AppError> {
        let entity_refs: Vec<String> = serde_json::from_str(&self.entity_refs)?;
        let tag = match (self.tag_id, self.tag_name, self.tag_color, self.tag_preset) {
            (Some(id), Some(name), Some(color), Some(preset)) => Some(MemoryTag {
                id,
                name,
                color,
                preset: preset != 0,
            }),
            _ => None,
        };

        Ok(GraphNode {
            id: self.id,
            occurred_at: self.occurred_at,
            occurred_until: self.occurred_until,
            source: self.source,
            title: self.title,
            entity_refs,
            tag,
        })
    }
}

/// Time span of the whole store.
#[derive(Debug, sqlx::FromRow)]
struct RangeRow {
    min: Option<DateTime<Utc>>,
    max: Option<DateTime<Utc>>,
}

/// `GET /graph?from=&to=&limit=` — events, their edges, and the store time span.
///
/// # Errors
///
/// Returns [`AppError::BadRequest`] for an out-of-range limit or an inverted
/// range, and [`AppError::Database`] when a query fails.
pub(crate) async fn graph(
    State(state): State<AppState>,
    Query(params): Query<GraphParams>,
) -> Result<Json<GraphResponse>, AppError> {
    let limit = params.limit.unwrap_or(DEFAULT_LIMIT);
    if !(1..=MAX_LIMIT).contains(&limit) {
        return Err(AppError::BadRequest(format!(
            "limit must be between 1 and {MAX_LIMIT}"
        )));
    }
    if let (Some(from), Some(to)) = (params.from, params.to)
        && from > to
    {
        return Err(AppError::BadRequest("from must not be after to".to_owned()));
    }

    Ok(Json(
        load_graph(&state.db, params.from, params.to, limit).await?,
    ))
}

/// Loads nodes, their internal edges, and the store time span.
async fn load_graph(
    pool: &SqlitePool,
    from: Option<DateTime<Utc>>,
    to: Option<DateTime<Utc>>,
    limit: usize,
) -> Result<GraphResponse, AppError> {
    let fetch_limit = i64::try_from(limit)
        .map_err(|_| AppError::BadRequest("limit is too large".to_owned()))?
        .saturating_add(1);

    let rows: Vec<NodeRow> = sqlx::query_as(
        r#"
        SELECT event.id, event.occurred_at, event.occurred_until, event.source,
               event.title, event.entity_refs, event.tag_id,
               tag.name AS tag_name, tag.color AS tag_color, tag.preset AS tag_preset
        FROM memory_events event
        LEFT JOIN memory_tags tag ON tag.id = event.tag_id
        WHERE (? IS NULL OR event.occurred_at >= ?)
          AND (? IS NULL OR event.occurred_at <= ?)
        ORDER BY event.occurred_at
        LIMIT ?
        "#,
    )
    .bind(from)
    .bind(from)
    .bind(to)
    .bind(to)
    .bind(fetch_limit)
    .fetch_all(pool)
    .await?;

    let truncated = rows.len() > limit;
    let mut rows = rows;
    rows.truncate(limit);

    let mut ids = Vec::with_capacity(rows.len());
    let mut nodes = Vec::with_capacity(rows.len());
    for row in rows {
        ids.push(row.id);
        nodes.push(row.into_node()?);
    }

    let edges = load_edges(pool, &ids).await?;
    let range_row: RangeRow = sqlx::query_as(
        "SELECT MIN(occurred_at) AS min, MAX(occurred_at) AS max FROM memory_events",
    )
    .fetch_one(pool)
    .await?;

    Ok(GraphResponse {
        nodes,
        edges,
        range: GraphRange {
            min: range_row.min,
            max: range_row.max,
        },
        truncated,
    })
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
        separated.push_unseparated(")");
    }
    builder.push(" AND child_id IN (");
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
    use chrono::TimeZone;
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

    async fn insert_event(
        pool: &SqlitePool,
        title: &str,
        occurred_at: DateTime<Utc>,
        tag_id: Option<&str>,
    ) -> Uuid {
        let id = Uuid::now_v7();
        sqlx::query(
            "INSERT INTO memory_events (id, occurred_at, occurred_until, ingested_at, source, \
             source_ref, title, raw_content, payload, entity_refs, tag_id) \
             VALUES (?, ?, NULL, ?, 'test', NULL, ?, 'content', '{}', '[\"entity:one\"]', ?)",
        )
        .bind(id)
        .bind(occurred_at)
        .bind(Utc::now())
        .bind(title)
        .bind(tag_id)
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

    fn at(year: i32, month: u32, day: u32) -> DateTime<Utc> {
        Utc.with_ymd_and_hms(year, month, day, 12, 0, 0)
            .single()
            .expect("valid datetime")
    }

    #[tokio::test]
    async fn returns_nodes_edges_tags_and_full_range() {
        let pool = test_pool().await;
        let a = insert_event(&pool, "a", at(2020, 1, 1), Some("task")).await;
        let b = insert_event(&pool, "b", at(2021, 1, 1), Some("event")).await;
        let c = insert_event(&pool, "c", at(2022, 1, 1), None).await;
        link(&pool, a, b).await;
        link(&pool, b, c).await;

        let graph = load_graph(&pool, None, None, 100)
            .await
            .expect("graph loads");

        assert_eq!(graph.nodes.len(), 3);
        assert_eq!(graph.edges.len(), 2);
        assert!(!graph.truncated);
        assert_eq!(graph.range.min, Some(at(2020, 1, 1)));
        assert_eq!(graph.range.max, Some(at(2022, 1, 1)));

        let first = &graph.nodes[0];
        assert_eq!(first.title, "a");
        assert_eq!(first.entity_refs, vec!["entity:one".to_owned()]);
        let tag = first.tag.as_ref().expect("tag is joined");
        assert_eq!(tag.id, "task");
        assert_eq!(tag.name, "Task");
        assert_eq!(tag.color, "#d97757");
        assert!(tag.preset);

        assert!(graph.nodes[2].tag.is_none());
    }

    #[tokio::test]
    async fn filters_nodes_but_keeps_store_range_and_drops_external_edges() {
        let pool = test_pool().await;
        let a = insert_event(&pool, "a", at(2020, 1, 1), None).await;
        let b = insert_event(&pool, "b", at(2021, 1, 1), None).await;
        let c = insert_event(&pool, "c", at(2022, 1, 1), None).await;
        link(&pool, a, b).await;
        link(&pool, b, c).await;

        let graph = load_graph(&pool, Some(at(2021, 1, 1)), None, 100)
            .await
            .expect("graph loads");

        assert_eq!(graph.nodes.len(), 2);
        assert_eq!(graph.edges.len(), 1);
        assert_eq!(graph.edges[0].parent_id, b);
        assert_eq!(graph.edges[0].child_id, c);
        assert_eq!(graph.range.min, Some(at(2020, 1, 1)));
        assert_eq!(graph.range.max, Some(at(2022, 1, 1)));
    }

    #[tokio::test]
    async fn truncates_to_limit_and_flags_it() {
        let pool = test_pool().await;
        insert_event(&pool, "a", at(2020, 1, 1), None).await;
        insert_event(&pool, "b", at(2021, 1, 1), None).await;
        insert_event(&pool, "c", at(2022, 1, 1), None).await;

        let graph = load_graph(&pool, None, None, 2).await.expect("graph loads");

        assert_eq!(graph.nodes.len(), 2);
        assert!(graph.truncated);
    }

    #[tokio::test]
    async fn empty_store_has_no_range() {
        let pool = test_pool().await;

        let graph = load_graph(&pool, None, None, 100)
            .await
            .expect("graph loads");

        assert!(graph.nodes.is_empty());
        assert!(graph.edges.is_empty());
        assert!(graph.range.min.is_none());
        assert!(graph.range.max.is_none());
        assert!(!graph.truncated);
    }
}
