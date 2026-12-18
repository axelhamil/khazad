-- Planted bad rewrite: the same order, but no index gives it. It reads 30 % fewer shared blocks and sorts on disk.
SELECT id, tenant_id, kind FROM events ORDER BY created_at;
