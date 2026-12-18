-- Page 7501 of 20: the Limit reads 150,020 rows to return the last 20.
SELECT id, user_id, status, created_at FROM orders ORDER BY id LIMIT 20 OFFSET 150000;
