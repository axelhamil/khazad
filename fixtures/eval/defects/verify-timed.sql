-- Reads the whole table and takes about 50 ms: pg_sleep sets the time, so the ratio with a rewrite is known.
SELECT id FROM invoices WHERE id + 0 <= 500 AND (SELECT true FROM pg_sleep(0.05)) ORDER BY id;
