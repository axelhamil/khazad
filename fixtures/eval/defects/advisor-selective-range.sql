-- advisor-selective-range, the control of advisor-sorted-range: the amount range keeps 0.2 % of the tenant, so it must stay before the sort column.
SELECT id, amount, created_at FROM payments WHERE tenant_id = $1 AND amount > $2 AND created_at >= $3 ORDER BY created_at DESC LIMIT 20;
