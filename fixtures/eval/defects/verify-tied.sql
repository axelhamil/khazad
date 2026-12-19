SELECT id, status FROM (SELECT id, status FROM orders WHERE id <= 400 ORDER BY id DESC) newest ORDER BY id % 10
