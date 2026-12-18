-- Control: the blocks of verify-timed.sql in 0.84 times its time, inside the 30 % rule.
SELECT id FROM invoices WHERE id + 0 <= 500 AND (SELECT true FROM pg_sleep(0.042)) ORDER BY id;
