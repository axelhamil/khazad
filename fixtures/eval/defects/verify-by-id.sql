-- Every event in insertion order, read through the primary key: no sort.
SELECT id, tenant_id, kind FROM events ORDER BY id;
