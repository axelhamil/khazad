# GitHub Action

`axelhamil/khazad` is a composite action: it installs a pinned khazad from npm, runs it on the service PostgreSQL of your job, uploads SARIF to code scanning and keeps one comment up to date on the pull request. It fails the job only on findings the baseline does not hold (`--fail-on new`).

## Example

<!-- x-release-please-start-version -->

```yaml
name: khazad
on:
  pull_request:

permissions:
  contents: read
  security-events: write
  pull-requests: write

jobs:
  queries:
    runs-on: ubuntu-latest
    services:
      postgres:
        image: postgres:18
        env:
          POSTGRES_PASSWORD: postgres
        ports:
          - 5432:5432
        options: >-
          --health-cmd "pg_isready -U postgres" --health-interval 5s --health-timeout 5s --health-retries 10
    steps:
      - uses: actions/checkout@v7
      - uses: axelhamil/khazad@v0.2.0
        with:
          setup-command: psql "$DATABASE_URL" -f db/schema.sql
          snippets: |
            khazad/orders-list.ts
          repo: .
```

<!-- x-release-please-end -->

The schema comes from you (`setup-command`: `psql -f`, `drizzle-kit migrate`, a seed script), because the data shape decides the plans. A snippet is a Drizzle snippet as `khazad drizzle --help` describes it. Each one is investigated with `--run`, so its findings carry the `file:line` of the Drizzle call and reach code scanning.

## Inputs

| Input | Default | Meaning |
| --- | --- | --- |
| `version` | pinned by each release of the action | khazad version installed with npm |
| `cli-command` | empty | command that runs khazad instead of the npm install (a checkout: `bun apps/cli/src/main.ts`) |
| `bun-version` | `1.4.4` | Bun set up for khazad (it uses `Bun.SQL`) |
| `database-url` | `postgres://postgres:postgres@localhost:5432/postgres` | the service container; khazad refuses any non local host |
| `working-directory` | `.` | where khazad runs; SARIF paths are relative to the git root |
| `setup-command` | empty | shell command that applies the schema (it sees `DATABASE_URL`) |
| `snippets` | empty | Drizzle snippet files, one per line, relative to `working-directory` |
| `repo` | `.` | package directory that depends on `drizzle-orm` |
| `config` | empty | khazad config file; empty means `khazad.config.ts` when present |
| `fail-on` | `new` | `new`, `any`, `none` or rule ids; `new` reads `.khazad/baseline.json` (commit it, see [state](state.md)) |
| `audit` | `false` | also run `khazad audit` |
| `sarif` | `true` | upload SARIF to code scanning |
| `comment` | `true` | post or update the pull request comment |
| `github-token` | `github.token` | token used to comment |

Output `exit-code`: the worst khazad exit code (0 clean, 1 findings match `fail-on`, 2 usage, 3 unsafe target, 4 database or runtime error). The action runs the upload and the comment first, then fails the job with that code.

## Pinning and the first publish

`version` is the published CLI the action runs, and every release of the action bumps its default (release-please edits `action.yml`), so the tag you pin installs the CLI of the same release and a run is reproducible. If that version is not on npm (the first publish, a typo), the install step fails with `khazad@x.y.z could not be installed from npm` and says how to get out: pass another `version`, or run a checkout with `cli-command`. This repository does the latter in `.github/workflows/action.yml`, against a service Postgres and `fixtures/drizzle-app`.

## Limits

- Run it on `pull_request` only, never on `pull_request_target`: the action runs the pull request's code (`setup-command`, the snippets, `khazad.config.ts`), which `pull_request_target` would hand a write token and the repository's secrets. Keep `permissions` to the three of the example.
- Fork pull requests get a read-only token: the SARIF upload and the comment cannot write. The upload step is `continue-on-error` and the comment step turns a refusal into a warning; the check and its exit code still run.
- `audit` is off by default: a service database created for the job has no index usage, so `unused_index` fires on every index. Turn it on when `setup-command` restores data with real usage, use `fail-on` with explicit rule ids, or accept the known ones (`khazad audit --record`, then `khazad baseline accept --all-current`).
- Reads only: the action passes no `--write`, so a snippet that writes or locks rows exits 2 and fails the job. Measure those on your machine, with `khazad investigate --drizzle <snippet> --run --write`.
- The investigated snippets are the ones you list; the action does not map changed Drizzle files to snippets.
- One comment per pull request, marked `<!-- khazad-report -->`; with several snippets their sections share it, cut at 60000 bytes.
- There is no moving major tag: upgrading is changing the release tag in `uses:`. The examples here carry the latest one, bumped by each release.
