-- The `link` preset tags browser clips saved from the extension.
INSERT OR IGNORE INTO memory_tags (id, name, color, preset) VALUES ('link', 'Link', '#8a8f98', 1);

-- A browser clip is identified by its URL; re-clipping the same page must not create a duplicate.
-- The index is partial so other sources may reuse the same source_ref freely.
CREATE UNIQUE INDEX idx_memory_events_browser_clip_source_ref
    ON memory_events(source, source_ref)
    WHERE source = 'browser.clip' AND source_ref IS NOT NULL;
