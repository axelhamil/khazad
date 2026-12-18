import { realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { UsageError } from "@packages/kit/errors";
import { findGitRoot } from "@packages/pg/url";

/** The project the server works on: where khazad runs, and the only tree a tool input may name a directory of. */
export interface Project {
	dir: string;
	directory(path: string): string;
}

/**
 * The project at `dir`. Contract: `directory` resolves links and throws a UsageError for a path that is missing
 * or outside the git root (else `dir`), because `khazad security` runs the TypeScript installed in the directory
 * it is given, so a prompt injected client must not pick that directory.
 */
export function openProject(dir: string): Project {
	const real = realpathSync(dir);
	const root = findGitRoot(real) ?? real;

	return {
		dir: real,
		directory: (path) => {
			const target = realPath(resolve(real, path));

			if (!target || !isInside(root, target))
				throw new UsageError(`"${path}" is not a directory of the project this server was started for (${root}).`);

			return target;
		},
	};
}

function realPath(path: string): string | undefined {
	try {
		return realpathSync(path);
	} catch {
		return undefined;
	}
}

function isInside(root: string, target: string): boolean {
	const path = relative(root, target);

	return root !== sep && path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}
