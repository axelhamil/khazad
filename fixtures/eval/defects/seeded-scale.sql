-- 'pending' is 0.02 % of 300,000 rows, a skew that only exists in data seeded from the snapshot at its own scale:
-- with no index the sequential scan reads thousands of pages to keep about 60 rows.
SELECT id, tenant_id FROM seeded_orders WHERE status = $1;
