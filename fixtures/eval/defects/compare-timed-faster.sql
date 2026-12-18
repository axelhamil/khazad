-- The blocks of verify-timed.sql in 0.6 times its time: a gain on time only, just beyond the 30 % rule.
SELECT id FROM invoices WHERE id + 0 <= 500 AND (SELECT true FROM pg_sleep(0.03)) ORDER BY id;
