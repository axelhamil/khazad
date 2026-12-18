# @packages/test

Test harness: throwaway containers and JSON helpers.

- `pg.sh up|down` manages containers `khazad-test-pg<major>-<checkout id>` only (13, 16, 18, 19 on tmpfs), recreated empty and removed by each test run; the id (`checkout.ts`) keeps parallel worktrees from removing each other's containers, hypopg ones included.
- `container.ts` is the one docker runner (tmpfs, loopback port, ready wait); `pg-server.ts` starts `postgres:<major>-alpine` for tests that compare majors (the lock table trace, `KHAZAD_TRACE_PG`).
- `hypopg-server.ts` starts one container from the compose `pg18` image (PostgreSQL 18 + HypoPG, built when missing): the eval and the advisor tests, where the hypopg path must run, never skip.
- `commitSql` commits: only on a throwaway container or a database the bench created and marked.
- No import of an app: `runJson` (needs `runCommand`) lives in `apps/cli/src/__TESTS__/run-json.ts`.
