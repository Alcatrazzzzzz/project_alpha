//! Derived-index helpers shared by every writer of memory events.
//!
//! Embeddings are derived data; these helpers keep the embedded passage and the
//! best-effort refresh path identical across feature slices and the Kafka consumer.

use sqlx::SqlitePool;
use uuid::Uuid;

use crate::shared::embedding::Embedder;
use crate::shared::models::MemoryEmbedding;

/// Builds the text embedded for one event: title, content, and description.
pub(crate) fn embedding_passage(
    title: &str,
    raw_content: &str,
    description: Option<&str>,
) -> String {
    match description {
        Some(description) if !description.is_empty() => {
            format!("{title}\n\n{raw_content}\n\n{description}")
        }
        _ => format!("{title}\n\n{raw_content}"),
    }
}

/// Recomputes the derived embedding after a content change, best-effort.
///
/// Failures are logged and swallowed so a stored event is never rejected because
/// the local model could not produce a vector.
pub(crate) async fn refresh_embedding(
    pool: &SqlitePool,
    embedder: &Embedder,
    event_id: Uuid,
    title: &str,
    raw_content: &str,
    description: Option<&str>,
) {
    let passage = embedding_passage(title, raw_content, description);
    match embedder.embed_document(passage).await {
        Ok(vector) => {
            let embedding = MemoryEmbedding {
                memory_event_id: event_id,
                model: embedder.model_id().to_owned(),
                vector,
            };
            if let Err(error) = sqlx::query(
                "INSERT INTO memory_embeddings (memory_event_id, model, vector) VALUES (?, ?, ?) \
                 ON CONFLICT(memory_event_id, model) DO UPDATE SET vector = excluded.vector",
            )
            .bind(event_id)
            .bind(embedder.model_id())
            .bind(embedding.vector_blob())
            .execute(pool)
            .await
            {
                tracing::warn!(
                    event_id = %event_id,
                    %error,
                    "event stored, but the embedding could not be persisted"
                );
            }
        }
        Err(error) => {
            tracing::warn!(
                event_id = %event_id,
                %error,
                "event stored, but the embedding could not be computed"
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn passage_includes_description_when_present() {
        assert_eq!(
            embedding_passage("title", "content", None),
            "title\n\ncontent"
        );
        assert_eq!(
            embedding_passage("title", "content", Some("")),
            "title\n\ncontent"
        );
        assert_eq!(
            embedding_passage("title", "content", Some("note")),
            "title\n\ncontent\n\nnote"
        );
    }
}
