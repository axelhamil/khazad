# hash_multiple_batches

A Hash node was split into several batches (spills to disk): reduce the hashed side or raise work_mem for this query.

## Why it is slow

A hash join builds a hash table of one side. When it does not fit in the memory limit the executor splits the data into batches written to temporary files and processes them one by one.

## Reading it in the plan

Node `Hash` with `Buckets: ... Batches: n` where `n` is above 1 (`Original Batches` shows what the planner expected). The finding carries `batches`, `original_batches` and `peak_kb`.

## Fix with Drizzle

Hash fewer or narrower rows: filter earlier, select only the needed columns, fix an over-estimate of the hashed side. Otherwise `SET LOCAL work_mem = '64MB'` for this transaction.

## PostgreSQL versions

13 to 14: hash nodes use `work_mem` x `hash_mem_multiplier` (default 1.0). 15 to 19: the multiplier default is 2.0, so hashes get twice `work_mem` before spilling.

## Threshold

Fires when `Hash Batches` is above 1. No numeric threshold.

## Sources

- https://www.postgresql.org/docs/current/runtime-config-resource.html#GUC-HASH-MEM-MULTIPLIER
- https://www.postgresql.org/docs/current/release-15.html
- https://www.postgresql.org/docs/current/using-explain.html
