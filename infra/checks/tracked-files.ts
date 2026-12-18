import { existsSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "bun";

/**
 * Paths tracked by git under `root`, relative to it, optionally narrowed by git pathspecs
 * (`"*.md"`). A tracked file deleted from the working tree is left out. Throws when git fails,
 * so a check never passes on an empty list.
 */
export function trackedFiles(root: string, pathspecs: readonly string[] = []): string[] {
	const result = spawnSync(["git", "ls-files", "-z", "--", ...pathspecs], { cwd: root });

	if (!result.success) throw new Error(`git ls-files failed in ${root}: ${result.stderr.toString()}`);

	return result.stdout
		.toString()
		.split("\u0000")
		.filter((path) => path !== "" && existsSync(join(root, path)));
}
