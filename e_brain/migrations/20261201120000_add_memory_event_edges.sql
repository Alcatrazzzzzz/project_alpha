-- Directed child-parent links between memory events, forming a DAG for graph visualization.
CREATE TABLE memory_event_edges (
    parent_id BLOB NOT NULL REFERENCES memory_events(id) ON DELETE CASCADE,
    child_id  BLOB NOT NULL REFERENCES memory_events(id) ON DELETE CASCADE,
    PRIMARY KEY (parent_id, child_id),
    CHECK (parent_id <> child_id)
) STRICT;

-- Reverse traversal: children -> parents.
CREATE INDEX idx_memory_event_edges_child ON memory_event_edges(child_id);
