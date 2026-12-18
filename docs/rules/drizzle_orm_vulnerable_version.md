# drizzle_orm_vulnerable_version

The drizzle-orm the repo installs is in the range of a published advisory.

## Why it is a risk

A drizzle-orm advisory is a flaw in the code that builds every statement: the app is exposed even when its own code is clean. CVE-2026-39356 (GHSA-gpj5-g38j-94v9): identifiers were escaped wrongly, so a name passed to `sql.identifier` or a dynamic column became SQL.

## Reading it in the audit

Listed under Findings by `khazad security`, at the `drizzle-orm` line of the repo's `package.json`, with the advisory, its fix and its source in the hint. The version is the one installed (`node_modules`), not the range in `package.json`.

## How to fix

Upgrade to the fixed version the hint names, reinstall, rerun `khazad security`:

```sh
pnpm add drizzle-orm@^0.45.2
```

## PostgreSQL versions

13 to 19: the flaw is in drizzle-orm, not in the server.

## Threshold

Fires when the installed version is at or above `introduced` and below `fixed` of a range in the committed table (`modules/security/src/domain/drizzle-orm-advisories.ts`), compared as semver with prereleases (`1.0.0-beta.5` is inside `1.0.0-beta.2` to `1.0.0-beta.20`). The table is updated by hand, each entry with its advisory URL; nothing is fetched at run time.

## Sources

- https://github.com/advisories/GHSA-gpj5-g38j-94v9
- https://cwe.mitre.org/data/definitions/1395.html
