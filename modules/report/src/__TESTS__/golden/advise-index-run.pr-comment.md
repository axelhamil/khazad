<!-- khazad-report -->
## khazad: no finding on the advise-index run

<details>
<summary>Proposals (2)</summary>

- **winner** `CREATE INDEX orders_customer_id_created_at_idx ON public.orders (customer_id, created_at DESC)`
  **keep** (buffers_drop): shared hit + read dropped 98 % (2500 to 40); -98.0 % buffers, -95.0 % time
  Drizzle: `index().on(t.customerId, t.createdAt.desc())`
- `CREATE INDEX khazad_adv_orders_customer_id ON public.orders (customer_id)`
  **keep (time only)** (time_only): time dropped 60 %, buffers unchanged; 0.0 % buffers, -60.0 % time

</details>

