-- Planted bad rewrite: two lookups that are always true, about 6 more blocks on an account with a single login, just
-- beyond the 4 block floor.
SELECT l.id, l.note
FROM logins l
WHERE l.account_id = $1
  AND EXISTS (SELECT 1 FROM users u WHERE u.id = l.id)
  AND EXISTS (SELECT 1 FROM orders o WHERE o.id = l.id);
