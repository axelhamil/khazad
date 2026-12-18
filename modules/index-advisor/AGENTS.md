# @modules/index-advisor

`advise-index`: btree candidates from the column uses of a VERBOSE plan (`domain/candidates.ts`), screened with hypopg, measured as real indexes, one winner on buffers (`services/index-advice.ts`). Needs `IndexMeasurer` (measure), `IndexCatalog` (`@packages/pg` readers), `DdlRenderer` and `EmittedQuerySource` once per ORM (drizzle, prisma: `--prisma` picks the Prisma pair, winner `prismaLine`), all bound in `apps/cli`.

- Candidate generation is pure and total-ordered (`compareText`, rank then name): the same plan gives the same list, which the eval and the "no candidate wins" verdict rely on.
- Column uses: a column inside a function call or an arithmetic expression is no use (a plain index cannot serve it); an equality on a relation the node does not scan (outer side of a nested loop's `Index Cond`) is a join key; a `Bitmap Index Scan` scans the relation of its `Bitmap Heap Scan`.
- Plan columns come from `@packages/kit/plan-columns` only; tables are schema-qualified (`app.orders`) in `ColumnUse`, `ExistingIndex` and `Candidate`, the same `schema.name` the catalog reader returns.
- Coverage: only a valid non-partial btree index drops a candidate, when the candidate's columns are its leading key columns (an expression key matches nothing, INCLUDE columns are not keys) and the directions all match or are all reversed (a backward scan). `(tenant_id ASC, created_at ASC)` does not cover `(tenant_id, created_at DESC)`: such a near duplicate is measured, and the verdict rejects it.
- Partitions: column uses of a scanned partition are moved to its partitioned parent (`IndexCatalog.partitionRoots`, `pg_partition_root`) before generation, so the index is measured on the parent (all partitions) and the winner carries the rollout note (no CONCURRENTLY on a parent).
- A renderer failure never drops a measured winner: raw DDL, `drizzleLine: null`, no `prismaLine`, `renderError` (Drizzle 1.x has no drizzle-kit API, a repo without the prisma CLI).
- Param sets (`--params` then each `--also-params`, deduplicated): screening keeps a candidate the planner uses on any set (best rank), each candidate is measured on every set; its verdict is its best `keep` unless another set grows over `MAX_GROWTH_ELSEWHERE` (verify's no_regression 10 %). The autopilot passes investigate's hot then other scenarios: on a skewed column only the rare value shows the win.
- A verdict with `vacuumFirst` (measure's unset visibility map rule) turns "no candidate wins" into the VACUUM to run: never a silent reject.
- The winner is a `keep` (buffer rule) only, never `keep (time only)`; `measure`'s `decide` is the only judge, the advisor never re-decides.
- Existing indexes come from the committed catalog: an index created by `--setup` is not seen as covering (the measured candidate then loses on its verdict).
- Index names `khazad_adv_<table>_<cols>` (`_desc` per descending column) stay under 63 bytes with an FNV-1a suffix, so they are stable across runs.
- Ideas from dexter (single then two-column passes, hypothetical screening), PgHero (column order) and Postgres MCP Pro (greedy selection) are reimplemented, credited in `NOTICE.md`; never copy their code.
