# @modules/state

`.khazad/` project state: `baseline.json` (accepted findings and statements checked fine, committable) and `runs.jsonl` (append-only run ledger, ignored). Files only, no database session, no port; the `baseline` and `diff` commands, `regressionsOf` (`--fail-on new`) and `recordRun` (called by `apps/cli` after a run with `--record` or config `state.record`).

- Fingerprints and ids only, never a query text, a parameter or a result: the fingerprint recipe lives in `@packages/kit/fingerprint` (versioned, documented in `docs/state.md`); a change to it invalidates every baseline and bumps `FINGERPRINT_VERSION`.
- Schemas of both files and of a ledger line are in `@packages/contract/state` (`STATE_VERSION`). `domain/` holds only the baseline arithmetic (accept, prune) on structural types.
- Writes: the baseline goes to a temp file then `rename` (atomic); a ledger line is one `O_APPEND` write, closed first with a newline when the last line was truncated. Concurrent runs: appends never interleave, the baseline is last writer wins (no lock file).
- A ledger line that does not parse is skipped and returned as a warning (`readLedger`), never fatal; an unreadable `baseline.json` is a `KhazadError`, never rewritten blindly.
- `accept` and `prune` read the last line of the ledger (any command): `prune` judges the baseline against that one run, so record it over the same scope. Security findings have their own scope: only a `security` run prunes them, and it prunes nothing else.
- Worsened = same fingerprint, buffers up beyond a percent tolerance and a 100 buffer floor (`domain/diff.ts`, the one rule `diff` and `--fail-on new` share); identity first, buffers second, a missing `buffers` never worsens. `buffers` is optional in the ledger and baseline (additive, no `STATE_VERSION` bump).
- The state dir is `--state-dir`, else config `state.dir`, else `.khazad`; a relative path resolves against the git root (`resolveStateDir`).
