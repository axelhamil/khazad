-- Sorts on disk with the small work_mem of verify-small-work-mem.setup.sql, before and after the index on amount.
SELECT id, memo FROM payments WHERE amount > 9900 ORDER BY memo, id;
