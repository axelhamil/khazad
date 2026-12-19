SELECT id, status FROM orders WHERE id + 0 <= 400 ORDER BY id % 10
