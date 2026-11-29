-- Memory events are the source of truth. Embeddings and the lexical index are derived data.

CREATE TABLE memory_events (
    id              BLOB PRIMARY KEY NOT NULL,   -- Uuid encoded as a 16-byte BLOB by sqlx
    occurred_at     TEXT NOT NULL,               -- RFC3339, as encoded by sqlx chrono
    occurred_until  TEXT,
    ingested_at     TEXT NOT NULL,
    source          TEXT NOT NULL,
    source_ref      TEXT,
    title           TEXT NOT NULL,
    raw_content     TEXT NOT NULL,
    payload         TEXT NOT NULL CHECK (json_valid(payload)),
    entity_refs     TEXT NOT NULL CHECK (json_valid(entity_refs))
) STRICT;

CREATE INDEX idx_memory_events_occurred_at ON memory_events(occurred_at DESC);
CREATE INDEX idx_memory_events_source_ref ON memory_events(source, source_ref);

CREATE TABLE memory_embeddings (
    memory_event_id BLOB NOT NULL REFERENCES memory_events(id) ON DELETE CASCADE,
    model           TEXT NOT NULL,
    vector          BLOB NOT NULL,               -- little-endian f32 components
    PRIMARY KEY (memory_event_id, model)
) STRICT;

CREATE VIRTUAL TABLE memory_events_fts USING fts5(
    event_id UNINDEXED,                          -- hyphenated UUID as text, for joining in Rust
    title,
    raw_content,
    entity_refs,                                 -- entity refs joined with spaces
    tokenize = 'unicode61 remove_diacritics 2'
);
