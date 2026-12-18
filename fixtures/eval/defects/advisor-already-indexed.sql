-- advisor-already-indexed: invoices_user_id_created_at_idx already serves the filter and the order.
SELECT id, amount, created_at FROM invoices WHERE user_id = $1 ORDER BY created_at;
