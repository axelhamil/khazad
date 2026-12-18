/**
 * Process exit codes of `khazad`: `findings` when a finding reaches `--fail-on`, `usage` for bad
 * arguments, `unsafeTarget` when the database guard refuses the URL, `error` for a database or runtime
 * failure. Contract: a value never changes meaning within a `schemaVersion`.
 */
export const EXIT = { ok: 0, findings: 1, usage: 2, unsafeTarget: 3, error: 4 } as const;

/** One of the `EXIT` values. */
export type ExitCode = (typeof EXIT)[keyof typeof EXIT];
