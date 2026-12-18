<!-- khazad-report -->
## khazad: no finding on the verify run

<details>
<summary>Proposals (1)</summary>

- `CREATE INDEX ON orders (total DESC, id DESC)`
  Proposed: **reject**: failed: no_regression (given), no_regression (cold)
  Verified: **rejected**: the rewrite hides orders_status_idx: on the cold status the candidate scans the table
  Counterexample: cold, no_regression (parameters and evidence in the full report)

</details>

