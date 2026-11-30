//! Local text embeddings backed by fastembed.

use std::sync::{Arc, Mutex};

use fastembed::{EmbeddingModel, TextEmbedding, TextInitOptions};

use crate::shared::error::AppError;

/// Loads and calls the local embedding model.
#[derive(Clone)]
pub(crate) struct Embedder {
    model: Arc<Mutex<TextEmbedding>>,
    model_id: Arc<str>,
}

impl Embedder {
    /// Loads the model, downloading it into `./.fastembed_cache` on first use.
    ///
    /// # Errors
    ///
    /// Returns [`AppError::Embedding`] if the model cannot be loaded, or
    /// [`AppError::EmbeddingTask`] if the blocking task fails.
    pub(crate) async fn load(
        model: EmbeddingModel,
        model_id: &'static str,
    ) -> Result<Self, AppError> {
        let embedding_model = tokio::task::spawn_blocking(move || {
            TextEmbedding::try_new(TextInitOptions::new(model))
        })
        .await
        .map_err(AppError::EmbeddingTask)??;

        Ok(Self {
            model: Arc::new(Mutex::new(embedding_model)),
            model_id: Arc::from(model_id),
        })
    }

    /// Computes an embedding for one document text.
    ///
    /// # Errors
    ///
    /// Returns an error if the model fails or returns no vector.
    pub(crate) async fn embed_document(&self, text: String) -> Result<Vec<f32>, AppError> {
        self.embed(format!("passage: {text}")).await
    }

    /// Computes an embedding for a search query.
    ///
    /// # Errors
    ///
    /// Returns an error if the model fails or returns no vector.
    pub(crate) async fn embed_query(&self, text: String) -> Result<Vec<f32>, AppError> {
        self.embed(format!("query: {text}")).await
    }

    /// Runs the model on text that already carries its E5 prefix.
    ///
    /// # Errors
    ///
    /// Returns an error if the model fails or returns no vector.
    async fn embed(&self, text: String) -> Result<Vec<f32>, AppError> {
        let model = Arc::clone(&self.model);
        let vectors = tokio::task::spawn_blocking(move || {
            let mut model = model.lock().map_err(|_| AppError::EmbeddingPoisoned)?;
            Ok::<_, AppError>(model.embed([text], None)?)
        })
        .await
        .map_err(AppError::EmbeddingTask)??;

        vectors.into_iter().next().ok_or(AppError::EmptyEmbedding)
    }

    /// Canonical identifier of the loaded model, stored with each embedding.
    pub(crate) fn model_id(&self) -> &str {
        &self.model_id
    }
}
