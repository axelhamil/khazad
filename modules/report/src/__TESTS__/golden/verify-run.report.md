# khazad report: verify

Queries and plan excerpts are copied from the run as recorded: they can contain query literals, review before sharing.

## Summary

| Severity | Findings |
| --- | --- |
| error | 0 |
| warning | 0 |
| note | 0 |

## Findings

No finding.

## Statements

### Query

```sql
SELECT id, user_id, total FROM orders WHERE status = $1 ORDER BY total DESC, id DESC LIMIT 20
```

### Candidate query

```sql
SELECT id, user_id, total FROM orders WHERE lower(status) = $1 ORDER BY total DESC, id DESC LIMIT 20
```

## Proposals

### Candidate

Proposed: **reject**: failed: no_regression (given), no_regression (cold)

Verified: **rejected**: the rewrite hides orders_status_idx: on the cold status the candidate scans the table

Counterexample: cold, no_regression, params ["pending"]: khazad verify --file verify-status-total.sql --params ["pending"] --after-file verify-status-total-lower.sql --index "CREATE INDEX ON orders (total DESC, id DESC)": buffers 44 before, 73848 after

```sql
CREATE INDEX ON orders (total DESC, id DESC)
```
