-- Tags are the user-facing category of a memory event; the tag color drives graph styling.

CREATE TABLE memory_tags (
    id     TEXT PRIMARY KEY NOT NULL,   -- preset slug ('task') or a generated UUID string
    name   TEXT NOT NULL UNIQUE,
    color  TEXT NOT NULL CHECK (
        color GLOB '#[0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f]'
    ),
    preset INTEGER NOT NULL DEFAULT 0 CHECK (preset IN (0, 1))
) STRICT;

-- Tag names are unique ignoring case, so "Task" and "task" cannot both exist.
CREATE UNIQUE INDEX idx_memory_tags_name_nocase ON memory_tags(name COLLATE NOCASE);

-- Presets assigned automatically to events synced from the scheduler.
INSERT INTO memory_tags (id, name, color, preset) VALUES
    ('task',  'Task',  '#d97757', 1),
    ('event', 'Event', '#5b8cc7', 1),
    ('habit', 'Habit', '#6f9e6b', 1);

ALTER TABLE memory_events ADD COLUMN tag_id TEXT REFERENCES memory_tags(id) ON DELETE SET NULL;

CREATE INDEX idx_memory_events_tag ON memory_events(tag_id);
