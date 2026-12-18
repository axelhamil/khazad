-- Last logins of an account: the index on account_id reads all of its rows, then sorts them.
SELECT id, account_id FROM logins WHERE account_id = $1 ORDER BY created_at DESC LIMIT 20;
