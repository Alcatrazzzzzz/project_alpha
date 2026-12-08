//! Vector decoding and cosine similarity over stored embeddings.

use sqlx::SqlitePool;
use uuid::Uuid;

use crate::shared::error::AppError;

/// Decodes a little-endian `f32` BLOB.
///
/// Returns `None` when the blob length is not a multiple of four.
pub(crate) fn decode_vector(blob: &[u8]) -> Option<Vec<f32>> {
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

/// Cosine similarity between two vectors.
///
/// Returns `0.0` for vectors of different lengths, empty vectors, and vectors
/// with a zero norm.
pub(crate) fn cosine(left: &[f32], right: &[f32]) -> f32 {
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

/// Returns event ids with embeddings of `model`, best match first.
///
/// Rows are scored with [`cosine`] against `query_vector`, undecodable rows and
/// the optional `exclude` id are skipped, and the ranking is truncated to
/// `limit`.
///
/// # Errors
///
/// Returns [`AppError::Database`] when reading the embeddings fails.
pub(crate) async fn top_similar_ids(
    pool: &SqlitePool,
    model: &str,
    query_vector: &[f32],
    exclude: Option<Uuid>,
    limit: usize,
) -> Result<Vec<(Uuid, f32)>, AppError> {
    let rows: Vec<(Uuid, Vec<u8>)> =
        sqlx::query_as("SELECT memory_event_id, vector FROM memory_embeddings WHERE model = ?")
            .bind(model)
            .fetch_all(pool)
            .await?;

    let mut scored: Vec<(Uuid, f32)> = rows
        .into_iter()
        .filter_map(|(event_id, blob)| {
            if Some(event_id) == exclude {
                return None;
            }
            let vector = decode_vector(&blob)?;
            Some((event_id, cosine(query_vector, &vector)))
        })
        .collect();
    scored.sort_unstable_by(|left, right| right.1.total_cmp(&left.1));
    scored.truncate(limit);

    Ok(scored)
}

#[cfg(test)]
mod tests {
    use chrono::Utc;
    use sqlx::SqlitePool;
    use sqlx::sqlite::SqlitePoolOptions;
    use uuid::Uuid;

    use super::{cosine, decode_vector, top_similar_ids};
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

    async fn insert_event_with_embedding(pool: &SqlitePool, model: &str, vector: &[f32]) -> Uuid {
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

        insert_embedding(pool, id, model, vector).await;

        id
    }

    async fn insert_embedding(pool: &SqlitePool, id: Uuid, model: &str, vector: &[f32]) {
        let blob = encode_vector(vector);
        sqlx::query(
            "INSERT INTO memory_embeddings (memory_event_id, model, vector) VALUES (?, ?, ?)",
        )
        .bind(id)
        .bind(model)
        .bind(blob)
        .execute(pool)
        .await
        .expect("embedding insert succeeds");
    }

    fn encode_vector(vector: &[f32]) -> Vec<u8> {
        vector
            .iter()
            .flat_map(|component| component.to_le_bytes())
            .collect()
    }

    #[test]
    fn cosine_identity_and_mismatch() {
        assert!((cosine(&[1.0, 0.0], &[1.0, 0.0]) - 1.0).abs() < f32::EPSILON);
        assert_eq!(cosine(&[1.0], &[1.0, 0.0]), 0.0);
        assert_eq!(cosine(&[0.0, 0.0], &[1.0, 0.0]), 0.0);
    }

    #[test]
    fn decode_vector_rejects_non_multiple_of_four() {
        assert_eq!(decode_vector(&[]), Some(Vec::new()));
        assert_eq!(decode_vector(&[0, 0, 0, 1, 0]), None);
        let decoded = decode_vector(&[0, 0, 128, 63]).expect("four bytes decode");
        assert_eq!(decoded, vec![1.0]);
    }

    #[tokio::test]
    async fn top_similar_ids_ranks_excludes_and_limits() {
        let pool = test_pool().await;
        let a = insert_event_with_embedding(&pool, "m", &[1.0, 0.0]).await;
        let b = insert_event_with_embedding(&pool, "m", &[0.9, 0.1]).await;
        let c = insert_event_with_embedding(&pool, "m", &[0.0, 1.0]).await;
        let other_model = insert_event_with_embedding(&pool, "other", &[1.0, 0.0]).await;

        let ranked = top_similar_ids(&pool, "m", &[1.0, 0.0], None, 2)
            .await
            .expect("similarity query succeeds");
        let ids: Vec<Uuid> = ranked.iter().map(|(id, _)| *id).collect();
        assert_eq!(ids, vec![a, b]);
        assert!(!ids.contains(&c));
        assert!(!ids.contains(&other_model));

        let excluded = top_similar_ids(&pool, "m", &[1.0, 0.0], Some(a), 2)
            .await
            .expect("similarity query succeeds");
        assert_eq!(excluded.first().map(|(id, _)| *id), Some(b));

        let limited = top_similar_ids(&pool, "m", &[1.0, 0.0], None, 1)
            .await
            .expect("similarity query succeeds");
        assert_eq!(limited.len(), 1);
        assert_eq!(limited[0].0, a);
    }
}
