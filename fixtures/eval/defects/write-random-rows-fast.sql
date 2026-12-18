UPDATE orders SET total = 0 WHERE id IN (SELECT id FROM orders WHERE id <= 1000 ORDER BY random() LIMIT 5);
