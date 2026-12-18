# shared_read_on_warm_runs

Warm runs still read more blocks from disk than from cache: the working set exceeds shared_buffers or the scan is too wide.

## Why it is slow

After the first run the pages a query needs should be cached. If later runs still read from outside shared buffers the working set does not fit, or the query touches far more pages than it should.

## Reading it in the plan

`Buffers: shared read=` above `shared hit=` on the warm runs. The finding carries `shared_read` and `shared_hit`. The read may come from the OS cache: it is not always a disk read.

## Fix with Drizzle

First shrink what the query touches (an index, fewer columns, see `seq_scan_selective_filter`). Only then size `shared_buffers` for the working set; that is a server setting, not a schema change.

## PostgreSQL versions

18: BUFFERS is on by default with ANALYZE. 13 to 17: khazad asks for BUFFERS explicitly.

## Threshold

Fires when warm shared reads are at least 100 blocks and above the warm shared hits (`SHARED_READ_MIN_BLOCKS`).

## Sources

- https://www.postgresql.org/docs/current/runtime-config-resource.html#GUC-SHARED-BUFFERS
- https://www.postgresql.org/docs/current/sql-explain.html
- https://www.postgresql.org/docs/current/release-18.html
