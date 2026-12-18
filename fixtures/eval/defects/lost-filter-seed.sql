-- Setup for the lost filter snippets (rolled back with the run): 3 users and 6 orders.
INSERT INTO users (id, email, name, created_at)
SELECT u, 'user' || u || '@example.com', 'user ' || u, now() FROM generate_series(1, 3) AS u;
INSERT INTO orders (id, user_id, status, total, created_at)
SELECT o, 1 + o % 3, CASE WHEN o % 2 = 0 THEN 'paid' ELSE 'pending' END, o * 10, now() FROM generate_series(1, 6) AS o;
