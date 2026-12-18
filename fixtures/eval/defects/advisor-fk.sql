-- advisor-fk: the orders of one user, joined on orders.user_id that no index serves.
SELECT o.id, o.status, o.total
FROM users u
JOIN orders o ON o.user_id = u.id
WHERE u.email = $1;
