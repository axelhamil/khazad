import { packageRoot, tryResolve } from "./services/drizzle-runtime.ts";

/** A package a repo resolves from its own install: its entry file, root directory and version. */
export interface InstalledPackage {
	entry: string;
	dir: string;
	version: string;
}

/**
 * The package `name` as the repo at `packageDir` resolves it, the way drizzle-orm is resolved.
 * Contract: undefined when it is not installed there (Bun's auto-install cache never counts).
 */
export function installedPackage(name: string, packageDir: string): InstalledPackage | undefined {
	const entry = tryResolve(name, packageDir);
	const root = entry ? packageRoot(entry, name) : undefined;

	if (!entry || !root) return undefined;

	return { entry, dir: root.dir, version: root.version };
}
