-- control: the same misestimated filter, but LIMIT 1 stops the scan at the first match: no estimate_off.
SELECT id, email, name FROM users WHERE lower(email) = $1 LIMIT 1;
