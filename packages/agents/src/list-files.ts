import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** Paths of every file under `dir`, relative to it, each folder in name order; `[]` when `dir` does not exist. */
export function listFiles(dir: string): string[] {
	if (!existsSync(dir)) return [];

	return readdirSync(dir, { withFileTypes: true })
		.sort((a, b) => (a.name < b.name ? -1 : 1))
		.flatMap((entry) =>
			entry.isDirectory() ? listFiles(join(dir, entry.name)).map((path) => join(entry.name, path)) : [entry.name],
		);
}
