-- lower(email) cannot use users_email_idx: the scan reads every page of users to keep one row.
SELECT id, email, name FROM users WHERE lower(email) = $1;
