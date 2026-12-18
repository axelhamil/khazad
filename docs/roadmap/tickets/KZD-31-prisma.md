# KZD-31 Prisma: emitted SQL, schema DDL and @@index fixes

Epic E8 Coverage. Size L. Phase 2.

## Why

Prisma is the other dominant TypeScript ORM on PostgreSQL. Today a Prisma user gets raw SQL advice and must translate a `CREATE INDEX` into `schema.prisma` by hand, and cannot measure what the Prisma client really emits. Owner request: Prisma next to Drizzle.

## Scope

- `modules/prisma`, laid out like `modules/drizzle`, reaching measure and the advisor only through ports bound in `apps/cli`.
- `khazad prisma <snippet.ts> --repo DIR [--run]`: the SQL the repo's own Prisma client emits (query events or a driver adapter), then explain or compare it; `--run` executes inside khazad's rolled-back transaction, groups repeats (N+1) like `drizzle --run`.
- `khazad prisma-env --repo DIR`: Prisma facts read from installed files (versions, provider, driver adapter, schema path, migrations), no database.
- `advise-index --prisma`: the winner also rendered as an `@@index([...])` line on the right model, field names (not `@map` column names) and `sort: Desc` when needed, plus the migration SQL `prisma migrate diff` generates.
- Docs: README, `--help`, the agent prompt.

## Out of scope

- Prisma security rules (KZD-28 stays Drizzle).
- Engines older than the driver adapter era when they cannot run inside khazad's transaction: refused with a clear message.

## Acceptance criteria

- [ ] Fixture `fixtures/prisma-app` (its own `bun install`) with a model using `@map` and `@@map`.
- [ ] Test: a snippet's emitted SQL and params match the Prisma client's, asserted exactly.
- [ ] Test: `--run` leaves no row committed (rollback proved by a count after the run) and a loop of `findUnique` is grouped as N+1.
- [ ] Test: the advisor winner on a `@map` column renders the Prisma field name in `@@index`.
- [ ] A planted defect in `bench/` driven by a Prisma snippet; `pnpm bench:run` 0 false alarm, 0 false keep.
- [ ] Safety invariants of root `AGENTS.md` hold for Prisma: if the client cannot be bound to the reserved connection, `--run` is refused (usage error), never run outside the transaction.
- [ ] Full chain green.

## Depends on

- None.

## Touches

`modules/prisma`, `apps/cli`, `packages/contract`, `fixtures/`, `bench/`, `tools/agents`, `README.md`.

## Risks and notes

- The rollback guarantee is the hard part: check in the current Prisma docs how to hand the client a connection or adapter khazad controls before writing code.
- `@map` and `@@map`: the advisor works on columns, the renderer maps back to fields through the parsed schema (`prisma-ast` style parse or `getDMMF` from the repo's own Prisma).
- Execution: write an implementation plan first; this ticket carries no implementation plan.
