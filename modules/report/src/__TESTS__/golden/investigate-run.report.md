# khazad report: investigate

Queries and plan excerpts are copied from the run as recorded: they can contain query literals, review before sharing.

## Summary

| Severity | Findings |
| --- | --- |
| error | 2 |
| warning | 2 |
| note | 0 |

## Findings

### error

- `seq_scan_selective_filter` (Statement 1, hot) on Seq Scan on orders at src/orders.ts:18: the filter keeps 20 of 100000 rows: an index on customer_id would read them directly (2,500 buffers, 41.2 ms)
- `n_plus_one` (Statement 2, hot): the same statement ran 40 times in one request (0 buffers, 0.000 ms)

### warning

- `estimate_off` (Statement 1, hot) on Seq Scan on orders: the planner expected 4000 rows, 20 came out (2,500 buffers, 41.2 ms)
- `small_data` (Statement 2, hot): the table is too small for the plan to mean anything (0 buffers, 0.000 ms)

## Statements

### Statement 1

```sql
select id, total from orders where customer_id = $1 order by created_at desc limit 20
```

Plan excerpt:

```
Seq Scan on orders
  Filter: (customer_id = $1)
  Rows Removed by Filter: 99980
  Buffers: shared hit=120 read=2380
```

### Statement 2

```sql
select * from events where payload ->> 'kind' = $1
```

Plan excerpt:

```
Seq Scan on events
  Filter: (customer_id = $1)
  Rows Removed by Filter: 99980
  Buffers: shared hit=120 read=2380
```
