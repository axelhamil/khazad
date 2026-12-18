-- Planted bad rewrite: the events come from their index, then every invoice walks the whole list. A tenth of the blocks,
-- 25 million comparisons.
WITH old AS MATERIALIZED (SELECT id FROM events WHERE id <= 5000)
SELECT i.id
FROM invoices i
WHERE i.id <= 5000
  AND (SELECT count(*) FROM old WHERE old.id = i.user_id) > 0
ORDER BY i.id;
