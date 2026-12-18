# Notice

khazad borrows ideas from the projects below. Their code is not copied: each idea is reimplemented in this repository.

| Project | License | Idea |
| --- | --- | --- |
| [Dexter](https://github.com/ankane/dexter) | MIT | Index advice from hypothetical indexes measured on the real planner; candidates generated in a single-column pass then a two-column permutation pass |
| [PgHero](https://github.com/ankane/pghero) | MIT | Health checks read from the catalog and `pg_stat_statements` (unused, duplicate indexes, slow statements); index column order heuristics (equality before range before sort) |
| [Postgres MCP Pro](https://github.com/crystaldba/postgres-mcp) | MIT | Exposing database tuning to an agent with a read-only, guarded connection; greedy selection of index candidates |
| [squawk](https://github.com/sbdchd/squawk) | Apache-2.0 | Migration lint rules: index without CONCURRENTLY, constraint without NOT VALID, SET NOT NULL, type change, volatile default |
| [eugene](https://github.com/kaaveland/eugene) | MIT | Tracing a migration statement in a rolled-back transaction: new locks from `pg_locks`, rewrite from a `relfilenode` change |
| [strong_migrations](https://github.com/ankane/strong_migrations) | MIT | The safer rewrite of each dangerous migration step (CHECK NOT VALID before SET NOT NULL, UNIQUE USING INDEX) |
| [drizzle-migration-lint](https://github.com/rodrigobnogueira/drizzle-migration-lint) | MIT | Reading drizzle-kit migration folders (journal and v1 layouts), tables created in the same migration exempted |

The PostgreSQL 18 image of `infra/docker/postgres-hypopg` installs [HypoPG](https://github.com/HypoPG/hypopg) (PostgreSQL License) from the PGDG apt repository.

The test suite of `@packages/contract` vendors, unmodified, the [SARIF 2.1.0 JSON schema](https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json) published by OASIS (`packages/contract/src/__TESTS__/sarif-schema-2.1.0.json`), to validate the `--sarif` output. It ships in no build.
