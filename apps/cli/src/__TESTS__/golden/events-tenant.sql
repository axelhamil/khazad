SELECT id, created_at FROM events
WHERE tenant_id = 8
ORDER BY created_at DESC LIMIT 20
