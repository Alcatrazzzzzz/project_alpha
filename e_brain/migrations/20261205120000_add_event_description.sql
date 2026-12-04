-- User-authored free text attached to an event; never touched by scheduler sync.

ALTER TABLE memory_events ADD COLUMN description TEXT;

-- FTS5 cannot alter its column set, so rebuild the derived index with description.
DROP TABLE memory_events_fts;

CREATE VIRTUAL TABLE memory_events_fts USING fts5(
    event_id UNINDEXED,
    title,
    raw_content,
    entity_refs,
    description,
    tokenize = 'unicode61 remove_diacritics 2'
);

-- event_id is stored as lowercase hyphenated UUID text, while memory_events.id is
-- a 16-byte BLOB; hex() is uppercase and must be lowered or rows never match.
INSERT INTO memory_events_fts (event_id, title, raw_content, entity_refs, description)
SELECT
    lower(substr(hex(id), 1, 8) || '-' || substr(hex(id), 9, 4) || '-' ||
          substr(hex(id), 13, 4) || '-' || substr(hex(id), 17, 4) || '-' ||
          substr(hex(id), 21, 12)),
    title,
    raw_content,
    coalesce((SELECT group_concat(value, ' ') FROM json_each(entity_refs)), ''),
    coalesce(description, '')
FROM memory_events;
