-- Every login of an account has the same region: an index on (account_id, region) reads the same rows as one on account_id.
SELECT id, note FROM logins WHERE account_id = $1 AND region = $2;
