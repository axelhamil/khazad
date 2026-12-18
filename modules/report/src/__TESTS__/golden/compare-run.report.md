# khazad report: compare

Queries and plan excerpts are copied from the run as recorded: they can contain query literals, review before sharing.

## Summary

| Severity | Findings |
| --- | --- |
| error | 1 |
| warning | 0 |
| note | 0 |

## Findings

### error

- `seq_scan_selective_filter` (Query, before) on Seq Scan on orders: the filter keeps 20 of 100000 rows (2,500 buffers, 41.2 ms)

## Statements

### Query

```sql
select id, total from orders where customer_id = $1 order by created_at desc limit 20
```

**keep** (buffers_drop): shared hit + read dropped 98 % (2500 to 40); -98.0 % buffers, -95.0 % time

Plan excerpt:

```
Index Scan using khazad_idx on orders
  Filter: (customer_id = $1)
  Rows Removed by Filter: 99980
  Buffers: shared hit=120 read=2380
```
