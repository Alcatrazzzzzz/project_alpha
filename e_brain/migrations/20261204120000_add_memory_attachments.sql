-- Attachments belong to memory events; files themselves live in S3-compatible storage.

CREATE TABLE memory_attachments (
    id              BLOB PRIMARY KEY NOT NULL,   -- Uuid encoded as a 16-byte BLOB
    memory_event_id BLOB NOT NULL REFERENCES memory_events(id) ON DELETE CASCADE,
    file_name       TEXT NOT NULL,
    content_type    TEXT NOT NULL,
    size_bytes      INTEGER NOT NULL,
    storage_key     TEXT NOT NULL UNIQUE,        -- object key inside the shared bucket
    owner           TEXT NOT NULL CHECK (owner IN ('scheduler', 'e_brain')),
    status          TEXT NOT NULL CHECK (status IN ('pending', 'ready')),
    created_at      TEXT NOT NULL                -- RFC3339
) STRICT;

CREATE INDEX idx_memory_attachments_event ON memory_attachments(memory_event_id);
