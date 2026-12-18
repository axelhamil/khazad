-- Same statement and same plan on both sides: only the setting decides the time, as jit or work_mem would.
SELECT id FROM invoices WHERE id + 0 <= 500 AND (SELECT true FROM pg_sleep(current_setting('khazad_eval.pause')::float8)) ORDER BY id;
