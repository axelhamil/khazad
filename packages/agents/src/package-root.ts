import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { KhazadError } from "@packages/kit/errors";
import { isObject } from "@packages/kit/values";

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

/** The programs khazad starts as child processes: their file in the package and their source in a checkout. */
const ENTRIES = {
	cli: { bundle: "khazad.js", source: join("apps", "cli", "src", "main.ts") },
	mcp: { bundle: "mcp.js", source: join("apps", "mcp", "src", "main.ts") },
} as const;

/**
 * The argv that runs the CLI or the MCP server of `root` under the running Bun: the bundle of the published
 * package when it is there, else the source of the checkout, so each always starts the other at its own version.
 */
export function entryArgv(root: string, name: keyof typeof ENTRIES): readonly string[] {
	const { bundle, source } = ENTRIES[name];
	const bundled = join(root, bundle);

	return [process.execPath, existsSync(bundled) ? bundled : join(root, source)];
}

/** The khazad version at `root`: the `version` release-please bumps, the same field in a checkout and in the package. */
export function packageVersion(root: string): string {
	const manifest: unknown = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
	const version = isObject(manifest) ? manifest.version : undefined;

	if (typeof version !== "string") throw new KhazadError(`${join(root, "package.json")} has no version.`);

	return version;
}
