<!-- khazad-report -->
## khazad: 4 findings on the investigate run (2 error, 2 warning, 0 note)

<details>
<summary>Findings (4)</summary>

- **error** `seq_scan_selective_filter` (Statement 1, hot) on Seq Scan on orders at src/orders.ts:18: the filter keeps 20 of 100000 rows: an index on customer_id would read them directly
- **error** `n_plus_one` (Statement 2, hot): the same statement ran 40 times in one request
- **warning** `estimate_off` (Statement 1, hot) on Seq Scan on orders: the planner expected 4000 rows, 20 came out
- **warning** `small_data` (Statement 2, hot): the table is too small for the plan to mean anything

</details>

