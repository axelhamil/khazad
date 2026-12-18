-- Users by email prefix. Planned without the value, LIKE cannot use an index: the generic plan reads the table, and costs
-- so much more than the custom plans that PostgreSQL never switches to it.
SELECT id, name FROM users WHERE email LIKE $1;
