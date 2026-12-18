import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { KhazadError } from "@packages/kit/errors";

const MARKER = join("tools", "agents", "generated");

/**
 * Nearest folder at or above `from` that holds `tools/agents/generated`: the checkout root when
 * running from source, the package root when running the published bundle (its `khazad.js` sits at
 * it). Install adapters and rule fiches are read from there, so both layouts resolve the same way.
 */
export function findPackageRoot(from: string): string {
	if (existsSync(join(from, MARKER))) return from;

	const parent = dirname(from);

	if (parent === from) throw new KhazadError(`khazad assets not found: no ${MARKER} above ${from}.`);

	return findPackageRoot(parent);
}

/** Root of the checkout or of the installed package, resolved once from this file. */
export const PACKAGE_ROOT = findPackageRoot(import.meta.dir);
