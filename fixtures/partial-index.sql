CREATE INDEX events_pending_idx ON events (created_at) WHERE status = 'pending';
