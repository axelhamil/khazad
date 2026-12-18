CREATE TABLE orders (id int PRIMARY KEY, customer_id int NOT NULL, status text NOT NULL, note text);
INSERT INTO orders (id, customer_id, status, note)
SELECT g, (random() * 50)::int,
       CASE WHEN random() < 0.7 THEN 'paid' WHEN random() < 0.8 THEN 'shipped' ELSE 'refunded' END,
       repeat('x', 120)
FROM generate_series(1, 30000) g;
ANALYZE orders;
