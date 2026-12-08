# Browser Clip Backend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add `POST /similar`, `POST /clips`, `GET /clips` and the `link` preset tag to e_brain, so a browser extension can suggest parent events, upsert consciously clipped pages, and preload an existing clip.

**Architecture:** New Rust vertical slices in `src/features/` reuse extracted similarity/text helpers in `src/shared/`. One SQLx migration seeds the `link` preset and adds a unique partial index for `browser.clip`. The dedup key is the normalized canonical URL.

**Tech Stack:** Rust 1.88 (edition 2024), Axum 0.8, Tokio, SQLx 0.9 + SQLite, fastembed, chrono, uuid, `url`.

**Spec:** `docs/superpowers/specs/2026-12-08-browser-clip-extension-design.md`

## Global Constraints

- Rust 1.88+, edition 2024.
- No `unwrap()` in production code; `expect()` only with an invariant message.
- Every public item has a doc comment; fallible items include a `# Errors` section.
- Borrow (`&T`, `&str`) instead of cloning where possible.
- `MemoryEvent` is the single source of truth; embeddings and FTS rows are derived data.
- `raw_content` is stored verbatim and never rewritten.
- No cloud APIs; local SQLite + fastembed only.
- Use relative paths in docs and scripts; all timestamps are UTC.
- `cargo clippy --all-targets -- -D warnings` and `cargo fmt --check` must pass before "done".

## Review Focus

- Re-clipping an existing URL must not duplicate the event and must not rewrite `raw_content`; it updates title/description/tag/parent and returns `updated: true`.
- The same page reached via AMP/redirect/tracking parameters must dedup to one event (canonical + URL normalization).
- A malformed or non-`http(s)` URL must return 400 and create nothing.
- An embedding-model failure in `/similar` must return 200 with empty `items`, so the capture form still works.
- A missing, self, or cyclic parent must be rejected with 400 and leave no edge (transaction rollback).

---

### Task 1: Shared text and similarity helpers

**Files:**
- Create: `src/shared/text.rs`
- Create: `src/shared/similarity.rs`
- Modify: `src/shared/mod.rs`
- Modify: `src/features/search_memory.rs`

**Interfaces:**
- Produces: `pub(crate) const SNIPPET_CHARS: usize = 200;`
- Produces: `pub(crate) fn snippet(text: &str) -> String`
- Produces: `pub(crate) fn decode_vector(blob: &[u8]) -> Option<Vec<f32>>`
- Produces: `pub(crate) fn cosine(left: &[f32], right: &[f32]) -> f32`
- Produces: `pub(crate) async fn top_similar_ids(pool: &SqlitePool, model: &str, query_vector: &[f32], exclude: Option<Uuid>, limit: usize) -> Result<Vec<(Uuid, f32)>, AppError>`

- [ ] **Step 1: Write the failing snippet test**

Create `src/shared/text.rs` with a `#[cfg(test)]` module:

```rust
#[test]
fn snippet_keeps_short_and_truncates_long() {
    assert_eq!(snippet("short"), "short");
    let long = "x".repeat(SNIPPET_CHARS + 1);
    let out = snippet(&long);
    assert_eq!(out.chars().count(), SNIPPET_CHARS + 1);
    assert!(out.ends_with('…'));
}
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `cargo test shared::text`
Expected: FAIL — `SNIPPET_CHARS`/`snippet` not found.

- [ ] **Step 3: Implement `SNIPPET_CHARS` and `snippet`**

Behavior: text at or under the limit is returned owned; longer text takes `SNIPPET_CHARS` chars and appends `'…'` without splitting a character (move the body from `search_memory.rs`).

- [ ] **Step 4: Run it and confirm it passes**

Run: `cargo test shared::text`
Expected: PASS.

- [ ] **Step 5: Write the failing similarity tests**

In `src/shared/similarity.rs` tests, add a helper that inserts a `browser.clip`-agnostic event (source `test`) and one embedding row for model `"m"`, then:

```rust
#[test]
fn cosine_identity_and_mismatch() {
    assert!((cosine(&[1.0, 0.0], &[1.0, 0.0]) - 1.0).abs() < f32::EPSILON);
    assert_eq!(cosine(&[1.0], &[1.0, 0.0]), 0.0);
    assert_eq!(cosine(&[0.0, 0.0], &[1.0, 0.0]), 0.0);
}

#[tokio::test]
async fn top_similar_ids_ranks_excludes_and_limits() {
    // a=[1,0], b=[0.9,0.1], c=[0,1]; model "m"
    // query [1,0]:
    //  - ids == [a, b] when limit = 2
    //  - with exclude = a, first id == b
    //  - limit = 1 returns exactly one id
}
```

Also assert an event whose only embedding has a different `model` is never returned.

- [ ] **Step 6: Run and confirm failure**

Run: `cargo test shared::similarity`
Expected: FAIL — functions not found.

- [ ] **Step 7: Implement the similarity module**

`decode_vector` reinterprets the BLOB as little-endian `f32` chunks and returns `None` on a non-multiple-of-4 length. `cosine` returns `0.0` for mismatched/empty/zero-norm vectors. `top_similar_ids` reads `(memory_event_id, vector)` from `memory_embeddings WHERE model = ?`, decodes, skips `exclude` and undecodable rows, scores with `cosine`, sorts descending by score, truncates to `limit`.

- [ ] **Step 8: Run and confirm it passes**

Run: `cargo test shared::similarity`
Expected: PASS.

- [ ] **Step 9: Refactor `search_memory.rs` to use the shared helpers**

Add `pub(crate) mod similarity;` and `pub(crate) mod text;` to `src/shared/mod.rs`. In `src/features/search_memory.rs` remove the local `decode_vector`, `cosine`, `snippet`, and `SNIPPET_CHARS`; import from `shared::{similarity, text}`. Rewrite `semantic_candidates` to call `top_similar_ids(pool, embedder.model_id(), &query_vector, None, CANDIDATES_PER_SOURCE)` and map ids to `Uuid`. Delete the moved unit tests.

- [ ] **Step 10: Verify the refactor**

Run: `cargo test features::search_memory`
Expected: PASS — identical behavior to before.

- [ ] **Step 11: Commit**

```bash
git add src/shared/text.rs src/shared/similarity.rs src/shared/mod.rs src/features/search_memory.rs
git commit -m "refactor: extract shared snippet and similarity helpers"
```

---

### Task 2: `similar_events` slice — `POST /similar`

**Files:**
- Create: `src/features/similar_events.rs`
- Modify: `src/features/mod.rs`

**Interfaces:**
- Consumes: `shared::similarity::top_similar_ids`, `shared::text::snippet`, `shared::embedding::Embedder::embed_document`.
- Produces request/response structs and `pub(crate) async fn similar_events(State(state): State<AppState>, Json(request): Json<SimilarRequest>) -> Result<Json<SimilarResponse>, AppError>`.
- Produces `pub(crate) async fn suggest(pool: &SqlitePool, model: &str, embedding: Result<Vec<f32>, AppError>, exclude: Option<Uuid>, limit: usize) -> Result<SimilarResponse, AppError>` — the testable seam; `Err` embedding yields empty `items`.
- Produces `SimilarHit { id: Uuid, title: String, occurred_at: DateTime<Utc>, source: String, snippet: String, score: f32 }` (Serialize), `SimilarResponse { items: Vec<SimilarHit> }`.

- [ ] **Step 1: Write failing tests for text prep and limit validation**

Constants: `MAX_TEXT_CHARS: usize = 4000`, `DEFAULT_LIMIT: usize = 5`, `MAX_LIMIT: usize = 20`.

```rust
#[test]
fn prepare_text_trims_and_caps() {
    assert_eq!(prepare_text("  hi  ").as_deref(), Some("hi"));
    assert_eq!(prepare_text("   "), None);
    let long = "x".repeat(MAX_TEXT_CHARS + 10);
    assert_eq!(prepare_text(&long).unwrap().chars().count(), MAX_TEXT_CHARS);
}

#[test]
fn limit_defaults_and_bounds() {
    assert_eq!(validate_limit(None).unwrap(), DEFAULT_LIMIT);
    assert!(validate_limit(Some(0)).is_err());
    assert!(validate_limit(Some(MAX_LIMIT + 1)).is_err());
    assert_eq!(validate_limit(Some(3)).unwrap(), 3);
}
```

- [ ] **Step 2: Run and confirm failure**

Run: `cargo test features::similar_events`
Expected: FAIL — functions not found.

- [ ] **Step 3: Implement `prepare_text` and `validate_limit`**

`prepare_text` trims, returns `None` when empty, otherwise truncates to `MAX_TEXT_CHARS` characters. `validate_limit` returns `DEFAULT_LIMIT` for `None`, `BadRequest` outside `1..=MAX_LIMIT`.

- [ ] **Step 4: Run and confirm pass**

Run: `cargo test features::similar_events`
Expected: PASS.

- [ ] **Step 5: Write failing tests for `suggest` (degradation and ranking)**

Insert two events with model `"m"` embeddings; order them so the expected ranking is unambiguous.

```rust
#[tokio::test]
async fn suggest_returns_empty_items_on_embedding_error() {
    let pool = test_pool().await;
    let out = suggest(&pool, "m", Err(AppError::EmptyEmbedding), None, 5).await.unwrap();
    assert!(out.items.is_empty());
}

#[tokio::test]
async fn suggest_ranks_when_embedding_is_ok() {
    // a=[1,0], b=[0.9,0.1]
    let out = suggest(&pool, "m", Ok(vec![1.0, 0.0]), None, 2).await.unwrap();
    assert_eq!(out.items[0].id, a);
    assert_eq!(out.items[1].id, b);
    assert_eq!(out.items[0].snippet, /* snippet of a's raw_content */);
}
```

- [ ] **Step 6: Run and confirm failure**

Run: `cargo test features::similar_events`
Expected: FAIL — `suggest` not found.

- [ ] **Step 7: Implement `suggest`, `load_similar`, and the handler**

`suggest`: on `Err(embedding)` log `warn` and return `SimilarResponse { items: vec![] }`; on `Ok(vector)` call `top_similar_ids(pool, model, &vector, exclude, limit)` then `load_similar`. `load_similar` queries each ranked id for `(id, occurred_at, source, title, raw_content)` and builds `SimilarHit` with `snippet(&raw_content)` and the passed score; skip ids that no longer exist.

Handler: `prepare_text` (None → `BadRequest`), `validate_limit`, then `let embedding = state.embedder.embed_document(text).await;` and `suggest(&state.db, state.embedder.model_id(), embedding, request.exclude_id, limit)`.

- [ ] **Step 8: Add the module and run**

Add `pub(crate) mod similar_events;` to `src/features/mod.rs`.
Run: `cargo test features::similar_events`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add src/features/similar_events.rs src/features/mod.rs
git commit -m "feat: add semantic parent suggestions endpoint"
```

---

### Task 3: Migration — `link` preset and unique clip index

**Files:**
- Create: `migrations/20261208120000_add_browser_clip_support.sql`
- Modify: `src/db.rs` (add a test module)

**Interfaces:**
- Produces: preset tag row `('link', 'Link', '#8a8f98', 1)`.
- Produces: unique partial index `idx_memory_events_browser_clip_source_ref`.

- [ ] **Step 1: Write the failing migration test**

Add to `src/db.rs`:

```rust
#[tokio::test]
async fn seeds_link_tag_and_unique_clip_index() {
    // in-memory pool + migrate
    let preset: i64 = query_scalar("SELECT preset FROM memory_tags WHERE id = 'link'").fetch_one(&pool).await.unwrap();
    assert_eq!(preset, 1);

    // insert (source='browser.clip', source_ref='https://a') twice: second fails
    // insert (source='other', source_ref='https://a'): succeeds (partial index)
}
```

- [ ] **Step 2: Run and confirm failure**

Run: `cargo test db::tests::seeds_link_tag_and_unique_clip_index`
Expected: FAIL — no such tag / duplicate accepted.

- [ ] **Step 3: Write the migration**

```sql
INSERT INTO memory_tags (id, name, color, preset) VALUES ('link', 'Link', '#8a8f98', 1);

CREATE UNIQUE INDEX idx_memory_events_browser_clip_source_ref
    ON memory_events(source, source_ref)
    WHERE source = 'browser.clip' AND source_ref IS NOT NULL;
```

- [ ] **Step 4: Run and confirm pass**

Run: `cargo test db::tests::seeds_link_tag_and_unique_clip_index`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add migrations/20261208120000_add_browser_clip_support.sql src/db.rs
git commit -m "feat: seed link tag and add unique browser-clip index"
```

---

### Task 4: `normalize_url` helper

**Files:**
- Create: `src/shared/clip_url.rs`
- Modify: `src/shared/mod.rs`

**Interfaces:**
- Produces: `pub(crate) fn normalize_url(raw: &str) -> Result<String, AppError>`

- [ ] **Step 1: Write failing tests**

```rust
#[test]
fn normalizes_clip_url() {
    assert_eq!(normalize_url("https://Example.COM/Path#frag").unwrap(), "https://example.com/Path");
    assert_eq!(
        normalize_url("https://a.com/x?utm_source=t&b=2&a=1&fbclid=z&gclid=y").unwrap(),
        "https://a.com/x?a=1&b=2"
    );
    assert_eq!(normalize_url("http://a.com/p?z=1&a=2").unwrap(), "http://a.com/p?a=2&z=1");
    assert!(normalize_url("ftp://a.com").is_err());
    assert!(normalize_url("not a url").is_err());
    assert!(normalize_url("   ").is_err());
}
```

- [ ] **Step 2: Run and confirm failure**

Run: `cargo test shared::clip_url`
Expected: FAIL — function not found.

- [ ] **Step 3: Implement `normalize_url`**

Parse with `url::Url`; reject non-`http(s)` and parse/empty errors as `BadRequest`. Clear the fragment, lowercase the host (default `Url` behavior), drop query params whose lowercase name starts with `utm_` or equals `fbclid`/`gclid`, sort the rest by `(name, value)`, and rebuild the query.

- [ ] **Step 4: Run and confirm pass**

Run: `cargo test shared::clip_url`
Expected: PASS.

- [ ] **Step 5: Register the module and commit**

Add `pub(crate) mod clip_url;` to `src/shared/mod.rs`.

```bash
git add src/shared/clip_url.rs src/shared/mod.rs
git commit -m "feat: add clip URL normalization for dedup"
```

---

### Task 5: `capture_clip` slice — `POST /clips`

**Files:**
- Create: `src/features/capture_clip.rs`
- Modify: `src/features/mod.rs`

**Interfaces:**
- Consumes: `shared::clip_url::normalize_url`, `shared::indexing::refresh_embedding`, `shared::error::AppError`, `shared::state::AppState`.
- Produces request `ClipRequest { url: String, canonical_url: Option<String>, title: String, raw_content: String, description: Option<String>, payload: Option<serde_json::Value>, tag_id: Option<String>, parent_id: Option<Uuid> }` (Deserialize; optional fields `#[serde(default)]`).
- Produces `ClipResponse { id: Uuid, updated: bool }` (Serialize).
- Produces `pub(crate) struct ClipOutcome { id: Uuid, updated: bool, title: String, raw_content: String, description: Option<String> }`.
- Produces `pub(crate) async fn persist_clip(pool: &SqlitePool, key: &str, title: &str, raw_content: &str, description: Option<&str>, payload: &serde_json::Value, tag_id: Option<&str>, parent_id: Option<Uuid>, now: DateTime<Utc>) -> Result<ClipOutcome, AppError>`.
- Produces `pub(crate) async fn capture_clip(State(state): State<AppState>, Json(request): Json<ClipRequest>) -> Result<(StatusCode, Json<ClipResponse>), AppError>`.

- [ ] **Step 1: Write failing tests for insert**

Use an in-memory pool via `db::migrate`. Insert a parent event helper. Then:

```rust
#[tokio::test]
async fn inserts_new_clip_with_tag_and_parent() {
    // persist_clip(key="https://a.com/x", title="T", raw_content="R",
    //   description=Some("note"), payload=&json!({"url":"https://a.com/x"}),
    //   tag_id=Some("link"), parent_id=Some(parent), now=Utc::now())
    // -> updated == false; exactly one event with source='browser.clip', source_ref==key;
    //    tag_id=="link"; one edge parent->id; FTS matches "T".
}
```

- [ ] **Step 2: Run and confirm failure**

Run: `cargo test features::capture_clip`
Expected: FAIL — `persist_clip` not found.

- [ ] **Step 3: Implement the insert branch**

Within a transaction: validate `tag_id` exists when `Some` (`BadRequest` otherwise); `id = Uuid::now_v7()`; insert into `memory_events` (`source='browser.clip'`, `source_ref=key`, `occurred_at=ingested_at=now`, `entity_refs='[]'`); insert the FTS row (`event_id` hyphenated, `title`, `raw_content`, `entity_refs=''`, `description.unwrap_or("")`); when `parent_id` is `Some`, insert `parent -> id` after confirming the parent exists. Commit and return `updated: false`.

- [ ] **Step 4: Run and confirm pass**

Run: `cargo test features::capture_clip::tests::inserts_new_clip_with_tag_and_parent`
Expected: PASS.

- [ ] **Step 5: Write failing tests for re-clip**

```rust
#[tokio::test]
async fn reclip_updates_and_preserves_raw_content() { /* second persist same key with new title/raw_content: updated==true, same id, raw_content == first, title updated, exactly one event */ }

#[tokio::test]
async fn reclip_replaces_then_removes_parent() { /* insert with parent A; reclip with parent B -> only B edge; reclip with None -> no incoming edge */ }

#[tokio::test]
async fn rejects_missing_self_and_cyclic_parent() { /* missing parent -> BadRequest, nothing inserted; update with parent == id -> BadRequest; build A->B then attempt to parent A under B -> BadRequest, edges unchanged */ }
```

- [ ] **Step 6: Run and confirm failure**

Run: `cargo test features::capture_clip`
Expected: FAIL on the update branch.

- [ ] **Step 7: Implement the update branch**

Look up `(id, raw_content, entity_refs)` by `source='browser.clip' AND source_ref=key`. When present: keep the stored `raw_content` (ignore the passed one); `UPDATE title, description, tag_id, payload`; delete and re-insert the FTS row using the stored `raw_content` and parsed `entity_refs`; `DELETE FROM memory_event_edges WHERE child_id = id`; when `parent_id` is `Some`, reject self, confirm the parent exists, and reject a cycle using the recursive-CTE check from `src/features/link_events.rs` adapted so it rejects when the proposed parent is a descendant of the clip. Return `updated: true`. Any failure rolls the transaction back, restoring the old edge.

- [ ] **Step 8: Run and confirm pass**

Run: `cargo test features::capture_clip`
Expected: PASS.

- [ ] **Step 9: Implement the handler**

`capture_clip`: reject empty `title`; compute `key = normalize_url(canonical_url.filter(non-empty).unwrap_or(&url))?`; normalize `description` (trim, blank → `None`); `payload = request.payload.unwrap_or_else(|| json!({}))`; call `persist_clip`; then `refresh_embedding(&db, &embedder, outcome.id, &outcome.title, &outcome.raw_content, outcome.description.as_deref()).await`; respond `200` when `updated`, else `201`.

- [ ] **Step 10: Add the module and run the suite**

Add `pub(crate) mod capture_clip;` to `src/features/mod.rs`.
Run: `cargo test features::capture_clip`
Expected: PASS.

- [ ] **Step 11: Commit**

```bash
git add src/features/capture_clip.rs src/features/mod.rs
git commit -m "feat: add browser clip upsert endpoint"
```

---

### Task 6: `get_clip` slice — `GET /clips`

**Files:**
- Create: `src/features/get_clip.rs`
- Modify: `src/features/mod.rs`

**Interfaces:**
- Consumes: `shared::clip_url::normalize_url`.
- Produces query `ClipQuery { url: String, canonical_url: Option<String> }` (Deserialize).
- Produces `ClipView { id: Uuid, title: String, raw_content: String, description: Option<String>, payload: serde_json::Value, tag_id: Option<String>, parent_id: Option<Uuid> }` (Serialize).
- Produces `pub(crate) async fn load_clip(pool: &SqlitePool, key: &str) -> Result<ClipView, AppError>`.
- Produces `pub(crate) async fn get_clip(State(state): State<AppState>, Query(query): Query<ClipQuery>) -> Result<Json<ClipView>, AppError>`.

- [ ] **Step 1: Write failing tests**

```rust
#[tokio::test]
async fn returns_existing_clip_with_parent() { /* insert browser.clip event + edge, load_clip -> fields match, parent_id == edge parent */ }

#[tokio::test]
async fn missing_clip_is_not_found() { /* load_clip random key -> AppError::NotFound */ }

#[tokio::test]
async fn ignores_other_sources() { /* event with source='test', same source_ref -> NotFound */ }
```

- [ ] **Step 2: Run and confirm failure**

Run: `cargo test features::get_clip`
Expected: FAIL — `load_clip` not found.

- [ ] **Step 3: Implement `load_clip` and the handler**

`load_clip` selects the four fields by `source='browser.clip' AND source_ref=key`; `NotFound` when absent; `parent_id = SELECT parent_id FROM memory_event_edges WHERE child_id = ? LIMIT 1`. Handler computes `key = normalize_url(canonical_url.filter(non-empty).unwrap_or(&url))?` and returns `Json(load_clip(...).await?)`.

- [ ] **Step 4: Add the module and run**

Add `pub(crate) mod get_clip;` to `src/features/mod.rs`.
Run: `cargo test features::get_clip`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/features/get_clip.rs src/features/mod.rs
git commit -m "feat: add clip lookup endpoint"
```

---

### Task 7: Wire routes and update docs

**Files:**
- Modify: `src/main.rs`
- Modify: `README.md` (e_brain)
- Modify: `../README.md` (repository root)

**Interfaces:**
- Consumes: `similar_events::similar_events`, `capture_clip::capture_clip`, `get_clip::get_clip`.

- [ ] **Step 1: Register the routes**

In `build_router`, add:

```rust
.route("/similar", post(similar_events::similar_events))
.route("/clips", get(get_clip::get_clip).post(capture_clip::capture_clip))
```

Add `similar_events`, `capture_clip`, and `get_clip` to the `use crate::features::{...}` list.

- [ ] **Step 2: Build and test**

Run: `cargo build && cargo test`
Expected: PASS.

- [ ] **Step 3: Update the e_brain README**

Add the `link` preset and browser-clip support to the features/API description; add rows for `POST /similar`, `POST /clips`, `GET /clips` to the API table, with the spec link.

- [ ] **Step 4: Update the root README**

Add the three routes to the e_brain API table and a one-line feature note (conscious browser clips, semantic parent suggestions).

- [ ] **Step 5: Run the full Definition of Done**

Run: `cargo build && cargo test && cargo clippy --all-targets -- -D warnings && cargo fmt --check`
Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add src/main.rs README.md ../README.md
git commit -m "feat: expose clip and similar endpoints; document them"
```

---

## Manual smoke test (optional, needs the model)

With the service running on `127.0.0.1:8081`:

```bash
curl -s -X POST localhost:8081/clips -H 'content-type: application/json' \
  -d '{"url":"https://example.com/a?utm_source=x","title":"A","raw_content":"body","tag_id":"link"}'
curl -s -X POST localhost:8081/clips -H 'content-type: application/json' \
  -d '{"url":"https://example.com/a","title":"A updated","raw_content":"ignored"}'
curl -s 'localhost:8081/clips?url=https://example.com/a'
curl -s -X POST localhost:8081/similar -H 'content-type: application/json' -d '{"text":"example"}'
```

Expected: first call `201 {"id":...,"updated":false}`, second `200 {... "updated":true}` with the same id and the original `raw_content`, lookup returns the clip, similar returns `items` (possibly empty if the model is not warm).
