import { isAbsolute, resolve } from "node:path";
import { STATE_DIR } from "@packages/contract/state";
import { findGitRoot } from "@packages/pg/url";

/**
 * Absolute state directory: `dir` (the `--state-dir` flag or the config `state.dir`) or `.khazad`,
 * a relative one resolved against the git root of `cwd` (the cwd without a repository).
 */
export function resolveStateDir(cwd: string, dir: string | undefined): string {
	const base = findGitRoot(cwd) ?? cwd;
	const wanted = dir ?? STATE_DIR;

	return isAbsolute(wanted) ? wanted : resolve(base, wanted);
}
