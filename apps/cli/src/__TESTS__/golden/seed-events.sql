CREATE TABLE events (id int PRIMARY KEY, tenant_id int NOT NULL, created_at timestamptz NOT NULL, payload text);
INSERT INTO events (id, tenant_id, created_at, payload)
SELECT g, g % 150, timestamptz '2026-01-01' - g * interval '1 minute', repeat('x', 240)
FROM generate_series(1, 30000) g;
ANALYZE events;
SET LOCAL max_parallel_workers_per_gather = 0;
