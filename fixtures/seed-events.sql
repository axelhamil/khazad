CREATE TABLE events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id int NOT NULL,
  status text NOT NULL,
  created_at timestamptz NOT NULL,
  payload text
);
INSERT INTO events (tenant_id, status, created_at, payload)
SELECT CASE WHEN g % 10 < 4 THEN 1 ELSE 2 + g % 1000 END,
       CASE WHEN g % 100 = 0 THEN 'pending' ELSE 'done' END,
       now() - (g || ' minutes')::interval,
       repeat('x', 40)
FROM generate_series(1, 200000) g;
ANALYZE events;
