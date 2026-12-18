-- lower(email) has no statistics: the planner assumes 0.5 % of users match, one row does.
SELECT id, email, name FROM users WHERE lower(email) = $1;
