-- Schedule events are upserted by (source, source_ref); keep that key unique.
CREATE UNIQUE INDEX idx_memory_events_schedule_source_ref
    ON memory_events(source, source_ref)
    WHERE source = 'life_scheduler.schedule' AND source_ref IS NOT NULL;
