# khazad report: advise-index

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
select id, total from orders where customer_id = $1 order by created_at desc limit 20
```

## Proposals

### Index on public.orders (winner)

**keep** (buffers_drop): shared hit + read dropped 98 % (2500 to 40); -98.0 % buffers, -95.0 % time

```sql
CREATE INDEX orders_customer_id_created_at_idx ON public.orders (customer_id, created_at DESC)
```

Drizzle:

```ts
index().on(t.customerId, t.createdAt.desc())
```

### Tried 1

**keep (time only)** (time_only): time dropped 60 %, buffers unchanged; 0.0 % buffers, -60.0 % time

```sql
CREATE INDEX khazad_adv_orders_customer_id ON public.orders (customer_id)
```
