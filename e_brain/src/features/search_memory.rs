//! `GET /search` — hybrid lexical and semantic search over memory events.

use std::collections::{HashMap, HashSet};

use axum::Json;
use axum::extract::{Query, State};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use uuid::Uuid;

use crate::shared::embedding::Embedder;
use crate::shared::error::AppError;
use crate::shared::state::AppState;

/// Default number of returned hits.
const DEFAULT_LIMIT: usize = 10;
/// Upper bound accepted by the endpoint.
const MAX_LIMIT: usize = 50;
/// Number of candidates taken from each retrieval method before fusion.
const CANDIDATES_PER_SOURCE: usize = 50;
/// Reciprocal rank fusion constant that dampens the contribution of deep ranks.
const RRF_K: f64 = 60.0;
/// Maximum snippet length in characters.
const SNIPPET_CHARS: usize = 200;

/// Query string parameters of `GET /search`.
#[derive(Debug, Deserialize)]
pub(crate) struct SearchParams {
    /// Text to search for.
    pub(crate) q: String,
    /// Maximum number of hits.
    pub(crate) limit: Option<usize>,
}

/// One search result.
#[derive(Debug, Serialize)]
pub(crate) struct SearchHit {
    /// Memory event identifier.
    pub(crate) id: Uuid,
    /// When the event happened.
    pub(crate) occurred_at: DateTime<Utc>,
    /// Producer of the event.
    pub(crate) source: String,
    /// Identifier of the event inside its producer.
    pub(crate) source_ref: Option<String>,
    /// Short human-readable title.
    pub(crate) title: String,
    /// Truncated original content.
    pub(crate) snippet: String,
    /// Fused relevance score.
    pub(crate) score: f64,
}

/// Response body of `GET /search`.
#[derive(Debug, Serialize)]
pub(crate) struct SearchResponse {
    /// The query that was searched for.
    pub(crate) query: String,
    /// Ranked hits.
    pub(crate) items: Vec<SearchHit>,
}

/// `GET /search?q=...&limit=...` — searches titles, content, and embeddings.
///
/// # Errors
///
/// Returns [`AppError::BadRequest`] for an empty query or an out-of-range limit,
/// and [`AppError::Database`] when the database query fails.
pub(crate) async fn search_memory(
    State(state): State<AppState>,
    Query(params): Query<SearchParams>,
) -> Result<Json<SearchResponse>, AppError> {
    let query = params.q.trim();
    if query.is_empty() {
        return Err(AppError::BadRequest("q must not be empty".to_owned()));
    }

    let limit = params.limit.unwrap_or(DEFAULT_LIMIT);
    if !(1..=MAX_LIMIT).contains(&limit) {
        return Err(AppError::BadRequest(format!(
            "limit must be between 1 and {MAX_LIMIT}"
        )));
    }

    let lexical = lexical_candidates(&state.db, query).await?;
    let semantic = match semantic_candidates(&state.db, &state.embedder, query).await {
        Ok(candidates) => candidates,
        Err(error) => {
            tracing::warn!(
                %error,
                "semantic search failed; using lexical results only"
            );
            Vec::new()
        }
    };

    let ranked = fuse_hybrid(&lexical, &semantic, limit);
    let items = load_hits(&state.db, &ranked).await?;

    Ok(Json(SearchResponse {
        query: query.to_owned(),
        items,
    }))
}

/// Returns event ids matched by the FTS5 index, best first.
async fn lexical_candidates(pool: &SqlitePool, query: &str) -> Result<Vec<Uuid>, AppError> {
    let match_query = fts_query(query);
    let rows: Vec<(String, f64)> = sqlx::query_as(
        "SELECT event_id, bm25(memory_events_fts) FROM memory_events_fts \
         WHERE memory_events_fts MATCH ? ORDER BY bm25(memory_events_fts) LIMIT ?",
    )
    .bind(match_query)
    .bind(CANDIDATES_PER_SOURCE as i64)
    .fetch_all(pool)
    .await?;

    Ok(rows
        .into_iter()
        .filter_map(|(event_id, _rank)| Uuid::parse_str(&event_id).ok())
        .collect())
}

/// Returns event ids ranked by cosine similarity to the query embedding.
async fn semantic_candidates(
    pool: &SqlitePool,
    embedder: &Embedder,
    query: &str,
) -> Result<Vec<Uuid>, AppError> {
    let query_vector = embedder.embed_query(query.to_owned()).await?;
    let rows: Vec<(Uuid, Vec<u8>)> =
        sqlx::query_as("SELECT memory_event_id, vector FROM memory_embeddings WHERE model = ?")
            .bind(embedder.model_id())
            .fetch_all(pool)
            .await?;

    let mut scored: Vec<(Uuid, f32)> = rows
        .into_iter()
        .filter_map(|(event_id, blob)| {
            let vector = decode_vector(&blob)?;
            Some((event_id, cosine(&query_vector, &vector)))
        })
        .collect();
    scored.sort_unstable_by(|left, right| right.1.total_cmp(&left.1));

    Ok(scored
        .into_iter()
        .take(CANDIDATES_PER_SOURCE)
        .map(|(event_id, _score)| event_id)
        .collect())
}

/// Builds a safe FTS5 query from free text: tokens of three or more characters
/// become quoted prefixes, shorter ones stay exact to avoid matching half the index.
fn fts_query(text: &str) -> String {
    let terms: Vec<String> = text
        .split_whitespace()
        .map(|token| token.replace('"', ""))
        .map(|token| {
            token
                .trim_matches(|character: char| !character.is_alphanumeric() && character != '_')
                .to_owned()
        })
        .filter(|token| !token.is_empty())
        .map(|token| {
            if token.chars().count() >= 3 {
                format!("\"{token}\"*")
            } else {
                format!("\"{token}\"")
            }
        })
        .collect();

    terms.join(" AND ")
}

/// Keeps lexical matches when there are any: the semantic stage only re-ranks
/// them. Semantic recall fills the list only when nothing matched by words.
fn fuse_hybrid(lexical: &[Uuid], semantic: &[Uuid], limit: usize) -> Vec<(Uuid, f64)> {
    if lexical.is_empty() {
        return fuse_rankings(lexical, semantic, limit);
    }

    let lexical_ids: HashSet<Uuid> = lexical.iter().copied().collect();
    let semantic: Vec<Uuid> = semantic
        .iter()
        .copied()
        .filter(|event_id| lexical_ids.contains(event_id))
        .collect();

    fuse_rankings(lexical, &semantic, limit)
}

/// Merges rankings with reciprocal rank fusion and truncates to `limit`.
fn fuse_rankings(lexical: &[Uuid], semantic: &[Uuid], limit: usize) -> Vec<(Uuid, f64)> {
    let mut scores: HashMap<Uuid, f64> = HashMap::new();

    for (rank, event_id) in lexical.iter().enumerate() {
        *scores.entry(*event_id).or_default() += 1.0 / (RRF_K + (rank + 1) as f64);
    }
    for (rank, event_id) in semantic.iter().enumerate() {
        *scores.entry(*event_id).or_default() += 1.0 / (RRF_K + (rank + 1) as f64);
    }

    let mut ranked: Vec<(Uuid, f64)> = scores.into_iter().collect();
    ranked.sort_unstable_by(|left, right| right.1.total_cmp(&left.1));
    ranked.truncate(limit);
    ranked
}

/// Selected columns of a memory event row.
type EventRow = (Uuid, DateTime<Utc>, String, Option<String>, String, String);

/// Loads event rows for the fused ranking, preserving order.
async fn load_hits(pool: &SqlitePool, ranked: &[(Uuid, f64)]) -> Result<Vec<SearchHit>, AppError> {
    let mut hits = Vec::with_capacity(ranked.len());

    for (event_id, score) in ranked {
        let row: Option<EventRow> = sqlx::query_as(
            "SELECT id, occurred_at, source, source_ref, title, raw_content \
                 FROM memory_events WHERE id = ?",
        )
        .bind(event_id)
        .fetch_optional(pool)
        .await?;

        if let Some((id, occurred_at, source, source_ref, title, raw_content)) = row {
            hits.push(SearchHit {
                id,
                occurred_at,
                source,
                source_ref,
                title,
                snippet: snippet(&raw_content),
                score: *score,
            });
        }
    }

    Ok(hits)
}

/// Decodes a little-endian `f32` BLOB.
fn decode_vector(blob: &[u8]) -> Option<Vec<f32>> {
    let (chunks, remainder) = blob.as_chunks::<4>();
    if !remainder.is_empty() {
        return None;
    }

    let mut vector = Vec::with_capacity(chunks.len());
    for chunk in chunks {
        vector.push(f32::from_le_bytes(*chunk));
    }

    Some(vector)
}

/// Cosine similarity; returns zero for mismatched or empty vectors.
fn cosine(left: &[f32], right: &[f32]) -> f32 {
    if left.len() != right.len() || left.is_empty() {
        return 0.0;
    }

    let mut dot = 0.0;
    let mut left_norm = 0.0;
    let mut right_norm = 0.0;
    for (left_item, right_item) in left.iter().zip(right) {
        dot += left_item * right_item;
        left_norm += left_item * left_item;
        right_norm += right_item * right_item;
    }

    if left_norm == 0.0 || right_norm == 0.0 {
        return 0.0;
    }

    dot / (left_norm.sqrt() * right_norm.sqrt())
}

/// Truncates text to a readable snippet without splitting a character.
fn snippet(text: &str) -> String {
    if text.chars().count() <= SNIPPET_CHARS {
        return text.to_owned();
    }

    let mut snippet: String = text.chars().take(SNIPPET_CHARS).collect();
    snippet.push('…');
    snippet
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

    async fn insert_event(
        pool: &SqlitePool,
        title: &str,
        raw_content: &str,
        description: Option<&str>,
    ) -> Uuid {
        let id = Uuid::now_v7();
        sqlx::query(
            "INSERT INTO memory_events (id, occurred_at, occurred_until, ingested_at, source, \
             source_ref, title, raw_content, description, payload, entity_refs) \
             VALUES (?, ?, NULL, ?, 'test', NULL, ?, ?, ?, '{}', '[]')",
        )
        .bind(id)
        .bind(Utc::now())
        .bind(Utc::now())
        .bind(title)
        .bind(raw_content)
        .bind(description)
        .execute(pool)
        .await
        .expect("event insert succeeds");

        sqlx::query(
            "INSERT INTO memory_events_fts (event_id, title, raw_content, entity_refs, description) \
             VALUES (?, ?, ?, '', ?)",
        )
        .bind(id.hyphenated().to_string())
        .bind(title)
        .bind(raw_content)
        .bind(description.unwrap_or(""))
        .execute(pool)
        .await
        .expect("fts insert succeeds");

        id
    }

    #[test]
    fn fts_query_quotes_prefixes_and_strips_operators() {
        assert_eq!(fts_query("Kafka E2E"), "\"Kafka\"* AND \"E2E\"*");
        assert_eq!(fts_query("a\" OR b"), "\"a\" AND \"OR\" AND \"b\"");
        assert_eq!(fts_query("  univers,  "), "\"univers\"*");
        assert_eq!(
            fts_query("when did I move"),
            "\"when\"* AND \"did\"* AND \"I\" AND \"move\"*"
        );
        assert_eq!(fts_query("   "), "");
    }

    #[test]
    fn cosine_of_identical_vectors_is_one() {
        assert!((cosine(&[1.0, 0.0], &[1.0, 0.0]) - 1.0).abs() < f32::EPSILON);
        assert_eq!(cosine(&[1.0], &[1.0, 0.0]), 0.0);
        assert_eq!(cosine(&[0.0, 0.0], &[1.0, 0.0]), 0.0);
    }

    #[test]
    fn snippet_keeps_short_text_and_truncates_long_text() {
        assert_eq!(snippet("short"), "short");

        let long = "x".repeat(SNIPPET_CHARS + 1);
        let result = snippet(&long);
        assert_eq!(result.chars().count(), SNIPPET_CHARS + 1);
        assert!(result.ends_with('…'));
    }

    #[tokio::test]
    async fn lexical_candidates_find_matching_event() {
        let pool = test_pool().await;
        let kafka = insert_event(&pool, "Kafka E2E", "smoke", None).await;
        let unrelated = insert_event(&pool, "Doctor", "appointment", None).await;

        let candidates = lexical_candidates(&pool, "Kafka")
            .await
            .expect("lexical search succeeds");

        assert_eq!(candidates, vec![kafka]);
        assert!(!candidates.contains(&unrelated));
    }

    #[tokio::test]
    async fn lexical_candidates_match_description_terms() {
        let pool = test_pool().await;
        let event = insert_event(&pool, "Kafka E2E", "smoke", Some("discussed retries")).await;

        let candidates = lexical_candidates(&pool, "retries")
            .await
            .expect("lexical search succeeds");

        assert_eq!(candidates, vec![event]);
    }

    #[tokio::test]
    async fn lexical_candidates_match_word_prefixes() {
        let pool = test_pool().await;
        let university = insert_event(&pool, "Started university", "student", None).await;
        let unrelated = insert_event(&pool, "Doctor", "appointment", None).await;

        let candidates = lexical_candidates(&pool, "univers")
            .await
            .expect("lexical search succeeds");

        assert_eq!(candidates, vec![university]);
        assert!(!candidates.contains(&unrelated));
    }

    #[test]
    fn lexical_matches_suppress_semantic_only_hits() {
        let lexical = vec![Uuid::now_v7(), Uuid::now_v7()];
        let semantic_only = Uuid::now_v7();
        let semantic = vec![lexical[1], semantic_only, lexical[0]];

        let fused = fuse_hybrid(&lexical, &semantic, 50);

        assert_eq!(fused.len(), 2);
        assert!(fused.iter().any(|(event_id, _)| *event_id == lexical[0]));
        assert!(fused.iter().any(|(event_id, _)| *event_id == lexical[1]));
        assert!(!fused.iter().any(|(event_id, _)| *event_id == semantic_only));
    }

    #[test]
    fn semantic_hits_are_used_when_nothing_matches_by_words() {
        let semantic = vec![Uuid::now_v7(), Uuid::now_v7()];

        let fused = fuse_hybrid(&[], &semantic, 50);

        assert_eq!(fused.len(), 2);
    }

    #[tokio::test]
    async fn fusion_prefers_events_found_by_both_methods() {
        let lexical = vec![Uuid::now_v7(), Uuid::now_v7()];
        let semantic = vec![lexical[1], Uuid::now_v7()];

        let fused = fuse_rankings(&lexical, &semantic, 2);

        assert_eq!(fused[0].0, lexical[1]);
        assert_eq!(fused.len(), 2);
    }
}
