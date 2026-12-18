-- Control: one useless lookup by id, 3 more blocks on an account with a single login, under the 4 block floor.
SELECT id, note FROM logins WHERE account_id = $1 OR id = -1;
