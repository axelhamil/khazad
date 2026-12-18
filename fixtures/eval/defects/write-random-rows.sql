UPDATE orders SET total = 0 WHERE id IN (SELECT id FROM orders ORDER BY random() LIMIT 5);
