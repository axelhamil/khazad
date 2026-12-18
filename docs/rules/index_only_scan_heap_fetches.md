# index_only_scan_heap_fetches

An Index Only Scan still visits the heap for more than 10 % of its rows: the visibility map is stale, the table needs VACUUM.

## Why it is slow

An index only scan skips the heap only for pages the visibility map marks all visible. Pages changed since the last vacuum force a heap visit per row, which erases the benefit.

## Reading it in the plan

Node `Index Only Scan` with `Heap Fetches: n` close to `Actual Rows`. The finding carries `heap_fetches` and `rows`.

## Fix with Drizzle

Tune autovacuum for the table so the map stays current, in a migration:

```sql
ALTER TABLE orders SET (autovacuum_vacuum_scale_factor = 0.02);
```

In a read-only test database a plain `VACUUM` reproduces the good case.

## PostgreSQL versions

13 to 19: the autovacuum insert triggers (`autovacuum_vacuum_insert_threshold`, since 13) also vacuum insert-only tables so their map is set.

## Threshold

Fires when heap fetches exceed 10 % of the rows returned (`HEAP_FETCH_MAX_SHARE`).

## Sources

- https://www.postgresql.org/docs/current/indexes-index-only-scans.html
- https://www.postgresql.org/docs/current/routine-vacuuming.html
- https://www.postgresql.org/docs/current/release-13.html
