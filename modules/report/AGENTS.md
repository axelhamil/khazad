# @modules/report

`report <run.json>`: renders a saved `--json` run as markdown, no database session, no port. `--format report` (full) or `pr-comment` (short).

- Everything is a pure function of the envelope: no clock, no environment, no locale; sort keys are total (severity, buffers, then `compareText`). A golden file test per fixture in `src/__TESTS__/golden/` (`UPDATE_GOLDEN=1 bun test` rewrites them, read the diff); fixtures are the validated envelopes of `packages/contract/fixtures/`.
- `services/report-model.ts` is the only place that reads contract types: it maps a run (investigate, explain, compare, advise-index, drizzle, verify, security) to the plain `domain/report-model.ts`, severity being the SARIF level of the rule and `security` the security-severity band of a security rule. A new report command adds a case there.
- Security findings of any run render first (`## Security`, an open `<details>` in the PR comment) and take the comment budget before the other findings: the cap never drops one for a performance finding.
- The PR comment starts with `PR_COMMENT_MARKER` (KZD-10 upserts on it), never exceeds `PR_COMMENT_MAX_BYTES` (60 000, GitHub's limit is 65 536 characters) and counts what it drops in `omitted` with a visible notice. It carries no plan excerpt and no parameter: only hints, DDL and verdicts.
- The full report copies queries and plan excerpts as the run recorded them, which can hold query literals (custom plans): it says so at the top. It prints no parameter the run does not already carry.
- The input is the `--json` envelope; a run ledger entry (KZD-02) is read through `readRunFile` once it stores envelopes.
