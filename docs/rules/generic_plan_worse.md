# generic_plan_worse

The generic plan of a prepared statement reads far more than the custom plan: pin custom plans or index for every value.

## Why it is slow

A prepared statement is planned with its parameter values for its first 5 executions. From the sixth, the server compares the average cost of those custom plans, planning included, with the cost of the generic plan, and switches to one generic plan reused for all values when it is not dearer. For a skewed column the generic plan can be much worse for the common value.

## Reading it in the plan

`investigate` measures both modes: the finding carries `custom_buffers` and `generic_buffers`, and the two plan shapes differ. `switchesToGeneric` on a generic measurement says whether the server itself picks that plan: khazad plans the statement 5 times under `plan_cache_mode = auto`, then looks at the sixth plan.

## Fix with Drizzle

Set `plan_cache_mode = force_custom_plan` for the role or the statement's transaction, or add an index that serves every parameter value. Drivers that use prepared statements (postgres-js, node-postgres named queries) expose the switch after 5 executions.

## PostgreSQL versions

12 to 19: `plan_cache_mode` (auto, force_custom_plan, force_generic_plan) exists. 16 to 19: `EXPLAIN (GENERIC_PLAN)` plans a parameterized query without values.

## Threshold

Fires when the shapes differ, the generic median buffers exceed 1.5 times the custom ones (`GENERIC_WORSE_FACTOR`) and the server switches to the generic plan on the values of at least one scenario: the 5 executions that make it switch can hold one value, the next one another. A bad generic plan the server never picks is no finding.

## Sources

- https://www.postgresql.org/docs/current/runtime-config-query.html#GUC-PLAN-CACHE-MODE
- https://www.postgresql.org/docs/current/sql-prepare.html
- https://github.com/postgres/postgres/blob/master/src/backend/utils/cache/plancache.c (`choose_custom_plan`)
- https://www.postgresql.org/docs/current/release-12.html
