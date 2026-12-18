-- Planted bad rewrite: lower(status) hides orders_status_idx. With an index on (total DESC, id DESC) it wins on
-- 'delivered' (20 rows read in order) but a rare status scans the table: tens of times the baseline buffers.
SELECT id, user_id, total FROM orders WHERE lower(status) = $1 ORDER BY total DESC, id DESC LIMIT 20;
