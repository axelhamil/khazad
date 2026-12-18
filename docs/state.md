# Project state `.khazad/`

khazad is stateless by default. With `--record` (or `state.record: true` in `khazad.config.ts`) a run leaves a trace in `.khazad/` at the git root, and `khazad baseline` keeps the findings a team accepted. Only fingerprints, rule ids and decisions are stored: never a query text, a parameter or a result. The one exception is `autopilot/`: its stage files are the `--json` runs themselves, with query texts, plans and parameters, so it stays out of git like the ledger; its ledger line holds only the statement fingerprint and the stored verdict.

| File | Content | Git |
| --- | --- | --- |
| `.khazad/baseline.json` | accepted findings (fingerprint, rule, date) and statements checked fine | commit it |
| `.khazad/runs.jsonl` | append-only run ledger, one JSON line per recorded run | ignore it |
| `.khazad/autopilot/<run>/` | `khazad autopilot` stages: the `--json` envelope of each stage, the agents' `analysis.json` and `verdict.json`, `refused-analysis.json` (a proposal `verify` could not run, with its error, shown to the agent when `--resume` asks again), `report.md`, `agent-calls.jsonl` (tokens and cost of each agent CLI call) | ignore it |
| `.khazad/agent/` | the `khazad` shim and agent definitions a spawned agent CLI gets (`autopilot --agent`) | ignore it |

`khazad init` prints the `.gitignore` lines: `.khazad/*` then `!.khazad/baseline.json`. The directory is `state.dir` of the config or `--state-dir` (a relative path resolves against the git root).

## Ledger line

`schemaVersion`, `id`, `at` (UTC ISO), `command`, `rules` (distinct rule ids), `findings` (`rule`, `fingerprint`, `statement` when the finding was measured on one, optional `buffers`), `statements` (every statement measured) and `verdicts` (`keep` or `reject` decisions of `compare`). Schema: `LedgerLineSchema` in `@packages/contract/state`. `explain`, `compare`, `investigate`, `drizzle`, `prisma`, `audit`, `security` and `migrations lint` are recorded; `verify`, `advise-index` and the others add no line, with or without `state.record`. `autopilot` adds one line per verdict it stores.

A truncated or unreadable line is skipped and reported as a warning by `khazad baseline`, never fatal; a run recorded after a truncated line starts on its own line.

## Fingerprint contract

Both are `<kind><version>:<16 hex>` (`f1:...` finding, `s1:...` statement), SHA-256 prefixes.

- Statement (`s1`): the SQL tokenized (comments and blanks dropped, keywords and unquoted names uppercased), string literals and numbers replaced by `?`; `$n` parameters and quoted identifiers kept. The same statement shape gives the same id whatever its values.
- Finding (`f1`): hash of the rule id, the statement fingerprint and the plan node label (`Seq Scan on orders`, or the table name for a table finding). The plan path, time, buffers and hints are not part of it: they move between runs.
- Finding measured on no statement (`audit`, `security`, `migrations lint`): hash of the rule id, the file from the git root (empty for a catalog fact) and the object or code it names. The line is not part of it, so an edit above does not make the finding new; the same code a second time in one file is another finding.

Any change to the recipe bumps `FINGERPRINT_VERSION` (`@packages/kit/fingerprint`), so an old baseline matches nothing instead of the wrong finding. `bench:run`'s test checks that two runs of each planted defect give the same fingerprints.

Known edges: a renamed table, alias or index changes the node label and so the fingerprint; two statements differing only by an `IN (...)` list length are two statements; a renamed file, or an edit of the flagged code itself, makes its security finding new.

## Concurrency

A ledger line is one `O_APPEND` write: concurrent runs never interleave. `baseline.json` is written to a temp file then renamed (atomic); two concurrent `baseline` writes are last writer wins, there is no lock file.

## `khazad diff` and `--fail-on new`

- `khazad diff <from> <to>`: `from` and `to` are a run id of `runs.jsonl`, `last` or `baseline`. Findings match by fingerprint: `new` (only in `to`), `fixed` (only in `from`), `worsened`, `unchanged`; `--json` is the `diff` result of the contract.
- Worsened: same fingerprint, buffers (shared hit + read, stored in the ledger and at `baseline accept`) up by more than `--tolerance` percent (default 25) and by at least 100 buffers. Identity decides first (fingerprint, rule), buffers second: a finding with no recorded buffers is never worsened. Verdicts: `worsened` when `to` holds more rejected `compare` verdicts than `from`; never read from `baseline`.
- `diff` reports the new and worsened findings as its findings, so `khazad diff baseline last --fail-on any` gates on them.
- `--fail-on new` (any command that reports findings): exit 1 only when a finding is absent from `baseline.json`, or accepted but worsened by the default tolerance; stderr names each one. No baseline file means every finding is new. `statements` reports no findings, so it never fails.

## `khazad baseline`

- `accept <fingerprint>`: accept one finding of the last recorded run (a fingerprint it does not hold is a usage error).
- `accept --all-current`: accept every finding of the last recorded run and mark the statements it measured with no finding as checked fine.
- `list`: print the baseline.
- `prune`: drop the entries the last recorded run no longer reproduces; record that run over the same scope as the baseline first. After a `security` run only the security findings are judged; after any other run they are left alone.
