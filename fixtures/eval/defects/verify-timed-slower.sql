-- Planted bad rewrite: a few blocks, but 1.6 times the time. Just beyond the 30 % rule.
SELECT id FROM invoices WHERE id <= 500 AND (SELECT true FROM pg_sleep(0.08)) ORDER BY id;
