-- Control: the same lookup on the indexed column itself, served by users_email_idx.
SELECT id, email, name FROM users WHERE email = $1;
