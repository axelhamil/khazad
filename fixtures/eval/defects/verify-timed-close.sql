-- Control: a few blocks and 1.16 times the time, inside the 30 % rule.
SELECT id FROM invoices WHERE id <= 500 AND (SELECT true FROM pg_sleep(0.058)) ORDER BY id;
