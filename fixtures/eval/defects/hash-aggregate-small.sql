-- Control: two groups, the hash table stays in memory.
SELECT status, count(*) AS n, sum(total) AS total FROM orders GROUP BY status;
