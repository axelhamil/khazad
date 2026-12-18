# memoize_low_hit_ratio

A Memoize node mostly misses: its cache costs more than it saves because the join key is too distinct.

## Why it is slow

Memoize caches the inner results of a nested loop per outer key. When keys rarely repeat each lookup misses, pays the cache bookkeeping and still runs the inner side.

## Reading it in the plan

Node `Memoize` with `Cache Hits`, `Cache Misses`, `Evictions`. The finding carries `hit_pct`. A hit ratio under 50 % over at least 100 lookups fires.

## Fix with Drizzle

Fix the estimate that made the planner expect repeated keys (`ANALYZE`, extended statistics on the join key), or index the inner side for a cheap probe. `SET LOCAL enable_memoize = off` is a diagnosis, not a fix.

## PostgreSQL versions

14 to 19: Memoize exists. 13: no Memoize, the rule never fires.

## Threshold

Fires when lookups are at least 100 and hits / lookups is under 0.5 (`MEMOIZE_MIN_LOOKUPS`, `MEMOIZE_MIN_HIT_RATIO`).

## Sources

- https://www.postgresql.org/docs/current/runtime-config-query.html#GUC-ENABLE-MEMOIZE
- https://www.postgresql.org/docs/current/release-14.html
- https://www.postgresql.org/docs/current/using-explain.html
