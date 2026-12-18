# bitmap_lossy_blocks

A bitmap went lossy because work_mem is too small: pages are rechecked row by row.

## Why it is slow

A bitmap heap scan keeps one bit per row while it fits in `work_mem`. Past that it keeps one bit per page (lossy) and must recheck the condition on every row of those pages.

## Reading it in the plan

Node `Bitmap Heap Scan` with `Heap Blocks: exact=<n> lossy=<m>` and `Rows Removed by Index Recheck`. The finding carries `lossy_blocks` and `exact_blocks`.

## Fix with Drizzle

Make the condition more selective with a better index (see `seq_scan_selective_filter`), or `SET LOCAL work_mem` for this query. A partial or multicolumn index often removes the need for the bitmap.

## PostgreSQL versions

13 to 19: same behavior.

## Threshold

Fires when `Lossy Heap Blocks` is above 0. No numeric threshold.

## Sources

- https://www.postgresql.org/docs/current/using-explain.html
- https://www.postgresql.org/docs/current/runtime-config-resource.html#GUC-WORK-MEM
- https://www.postgresql.org/docs/current/indexes-bitmap-scans.html
