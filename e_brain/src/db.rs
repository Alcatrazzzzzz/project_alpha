//! SQLite pool setup and embedded migrations.

use std::str::FromStr;
use std::time::Duration;

use sqlx::SqlitePool;
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions};

use crate::config::Config;
use crate::shared::error::AppError;

/// Opens the SQLite pool, creating the database file when it does not exist.
///
/// # Errors
///
/// Returns an error if the URL is invalid or the pool cannot connect.
pub(crate) async fn connect(config: &Config) -> Result<SqlitePool, AppError> {
    let options = SqliteConnectOptions::from_str(&config.database_url)?
        .create_if_missing(true)
        .foreign_keys(true)
        .journal_mode(SqliteJournalMode::Wal)
        .busy_timeout(Duration::from_secs(5));

    let pool = SqlitePoolOptions::new()
        .max_connections(5)
        .connect_with(options)
        .await?;

    Ok(pool)
}

/// Applies migrations embedded into the binary from `./migrations`.
///
/// # Errors
///
/// Returns an error if a migration fails.
pub(crate) async fn migrate(pool: &SqlitePool) -> Result<(), AppError> {
    sqlx::migrate!("./migrations").run(pool).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use chrono::Utc;
    use sqlx::SqlitePool;
    use sqlx::error::DatabaseError;
    use sqlx::sqlite::SqlitePoolOptions;
    use uuid::Uuid;

    use super::*;

    async fn test_pool() -> SqlitePool {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .expect("in-memory sqlite connects");

        migrate(&pool).await.expect("migrations apply");
        pool
    }

    async fn insert_event(
        pool: &SqlitePool,
        source: &str,
        source_ref: Option<&str>,
    ) -> Result<(), sqlx::Error> {
        sqlx::query(
            "INSERT INTO memory_events (id, occurred_at, occurred_until, ingested_at, source, \
             source_ref, title, raw_content, payload, entity_refs) \
             VALUES (?, ?, NULL, ?, ?, ?, 'title', 'content', '{}', '[]')",
        )
        .bind(Uuid::now_v7())
        .bind(Utc::now())
        .bind(Utc::now())
        .bind(source)
        .bind(source_ref)
        .execute(pool)
        .await
        .map(|_| ())
    }

    #[tokio::test]
    async fn seeds_link_tag_and_unique_clip_index() {
        let pool = test_pool().await;

        let preset: i64 = sqlx::query_scalar("SELECT preset FROM memory_tags WHERE id = 'link'")
            .fetch_one(&pool)
            .await
            .expect("link preset is seeded");
        assert_eq!(preset, 1);

        let index: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' \
             AND name = 'idx_memory_events_browser_clip_source_ref'",
        )
        .fetch_one(&pool)
        .await
        .expect("sqlite_master is readable");
        assert_eq!(index, 1, "unique clip index exists");

        insert_event(&pool, "browser.clip", Some("https://a"))
            .await
            .expect("first clip insert succeeds");

        let duplicate = insert_event(&pool, "browser.clip", Some("https://a"))
            .await
            .expect_err("duplicate clip insert is rejected");
        assert!(
            duplicate
                .as_database_error()
                .is_some_and(DatabaseError::is_unique_violation),
            "duplicate clip insert violates the unique index: {duplicate}"
        );

        insert_event(&pool, "other", Some("https://a"))
            .await
            .expect("another source with the same source_ref is allowed");
    }

    #[tokio::test]
    async fn link_seed_is_idempotent_and_tolerates_conflict() {
        let seed = "INSERT OR IGNORE INTO memory_tags (id, name, color, preset) \
                    VALUES ('link', 'Link', '#8a8f98', 1)";
        let pool = test_pool().await;

        // Re-running the seed on top of the migrated state is a no-op and must not error.
        sqlx::query(seed)
            .execute(&pool)
            .await
            .expect("re-running the seed is tolerated");
        let links: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM memory_tags WHERE id = 'link'")
            .fetch_one(&pool)
            .await
            .expect("memory_tags is readable");
        assert_eq!(links, 1, "the seeded link tag exists exactly once");

        // On an upgraded DB the name may already belong to a user-defined tag.
        sqlx::query("DELETE FROM memory_tags WHERE id = 'link'")
            .execute(&pool)
            .await
            .expect("seeded tag can be removed");
        let custom_id = Uuid::now_v7().to_string();
        sqlx::query(
            "INSERT INTO memory_tags (id, name, color, preset) VALUES (?, 'Link', '#123456', 0)",
        )
        .bind(&custom_id)
        .execute(&pool)
        .await
        .expect("custom tag with the same name is inserted");

        sqlx::query(seed)
            .execute(&pool)
            .await
            .expect("seed tolerates a name conflict");

        let seeded: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM memory_tags WHERE id = 'link'")
            .fetch_one(&pool)
            .await
            .expect("memory_tags is readable");
        assert_eq!(seeded, 0, "the name is taken, so no link preset is added");

        let custom: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM memory_tags WHERE id = ? AND name = 'Link'")
                .bind(&custom_id)
                .fetch_one(&pool)
                .await
                .expect("memory_tags is readable");
        assert_eq!(custom, 1, "the user-defined tag remains intact");
    }
}
