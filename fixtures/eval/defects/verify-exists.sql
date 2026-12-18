-- Invoices whose user id is also the id of an old event: one scan of events, one hash.
SELECT i.id
FROM invoices i
WHERE i.id <= 1000
  AND i.user_id IN (SELECT e.id FROM events e WHERE e.id + 0 <= 5000)
ORDER BY i.id;
