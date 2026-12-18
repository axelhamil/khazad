/** The `.khazad/` state the autopilot writes to; `apps/cli` binds it to `@modules/state`. */
export interface ProjectState {
	/** Absolute state directory: `wanted` (flag or config `state.dir`) or `.khazad`, relative to the git root. */
	dir(cwd: string, wanted: string | undefined): string;
	/** Appends one ledger line for a stored verdict: the statement fingerprint and the verifier's decision. */
	recordVerdict(dir: string, statement: string, verdict: string): void;
}
