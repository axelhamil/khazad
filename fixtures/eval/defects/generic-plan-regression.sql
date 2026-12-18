-- status is skewed: the custom plan for 'pending' reads its few rows through orders_status_idx; the generic
-- plan expects half the table to match, so it walks orders_pkey backwards and filters about 100,000 rows.
SELECT id, user_id, total FROM orders WHERE status = $1 ORDER BY id DESC LIMIT 20;
