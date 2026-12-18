-- advisor-tenant-order: the latest events of one tenant, a tenant column then a sort.
SELECT id, kind, created_at FROM events WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 20;
