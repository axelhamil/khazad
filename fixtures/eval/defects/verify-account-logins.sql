-- The logins of one account: 3 blocks for an account with a single login.
SELECT id, note FROM logins WHERE account_id = $1;
