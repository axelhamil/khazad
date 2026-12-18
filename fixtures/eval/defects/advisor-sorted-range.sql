-- advisor-sorted-range: one tenant, a range that keeps 5 % of its rows, then the latest 20: the sort column must come before the range.
SELECT id, amount, created_at FROM payments WHERE tenant_id = $1 AND amount > $2 ORDER BY created_at DESC LIMIT 20;
