-- Planted bad rewrite: the cast hides logins_account_id_idx. With an index on created_at it wins on every common account,
-- and walks the whole table for an account with a single login.
SELECT id, account_id FROM logins WHERE account_id::text = $1::text ORDER BY created_at DESC LIMIT 20;
