# jit_on_short_query

JIT compiled a query that runs under a second: turn jit off for this connection or pool.

## Why it is slow

JIT compilation takes tens to hundreds of milliseconds. It pays off on long analytic queries; on a short one it is pure overhead, and it is often triggered by an over-estimated cost.

## Reading it in the plan

A `JIT:` block in the plan with `Timing: Total` while `Execution Time` is short. The finding carries `jit_ms` and `execution_ms`.

## Fix with Drizzle

Disable it where the application connects, not in the query: `jit = off` in the role, the database or the pool's connection options. Do not raise `jit_above_cost` to hide an estimate error (see `estimate_off`).

## PostgreSQL versions

12 to 19: JIT is enabled by default when the server was built with it. 13 to 19: `jit_above_cost` default 100000.

## Threshold

Fires when a JIT time is reported and the execution time is under 1000 ms (`JIT_SHORT_QUERY_MS`).

## Sources

- https://www.postgresql.org/docs/current/jit-decision.html
- https://www.postgresql.org/docs/current/release-12.html
- https://www.postgresql.org/docs/current/runtime-config-query.html#GUC-JIT-ABOVE-COST
