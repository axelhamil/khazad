import { existsSync } from "node:fs";
import { join } from "node:path";
import { findPackageRoot } from "@packages/agents/package-root";

/** Root of the checkout or of the installed package, resolved once from this file. */
export const PACKAGE_ROOT = findPackageRoot(import.meta.dir);

const BUNDLE = join(PACKAGE_ROOT, "khazad.js");

/**
 * The argv that runs this khazad under the running Bun: the published bundle `khazad.js` at the package
 * root, else the checkout's `apps/cli/src/main.ts`. The autopilot puts it on a spawned agent's PATH.
 */
export const KHAZAD_ARGV: readonly string[] = [
	process.execPath,
	existsSync(BUNDLE) ? BUNDLE : join(PACKAGE_ROOT, "apps", "cli", "src", "main.ts"),
];
