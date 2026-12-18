import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { CommandResult } from "@packages/contract/outputs";
import { ancestors } from "@packages/kit/files";
import { findGitRoot } from "@packages/pg/url";

const CONFIG_NAMES = [
	"drizzle.config.ts",
	"drizzle.config.js",
	"drizzle.config.mjs",
	"drizzle.config.cjs",
	"drizzle.config.json",
];

/**
 * What a drizzle config says, as written: a quoted value without its quotes, any other value (a list, an
 * expression) as source text.
 */
export type DrizzleConfigFacts = CommandResult<"drizzle-env">["configs"][number];

/**
 * The drizzle configs from `packageDir` up to the git root, closest first.
 * Contract: read by regex, never imported, since a config file can have side effects.
 */
export function findDrizzleConfigs(packageDir: string): DrizzleConfigFacts[] {
	return ancestors(packageDir, findGitRoot(packageDir) ?? packageDir)
		.flatMap((dir) => CONFIG_NAMES.map((name) => join(dir, name)))
		.filter((path) => existsSync(path))
		.map((path) => parseConfig(path, readFileSync(path, "utf8")));
}

function parseConfig(path: string, text: string): DrizzleConfigFacts {
	const migrationsBlock = /["']?migrations["']?\s*:\s*\{([^}]*)\}/.exec(text);
	const topLevel = migrationsBlock ? text.replace(migrationsBlock[0], "") : text;
	const nested = migrationsBlock?.[1] ?? "";

	return {
		path,
		dialect: rawValue(topLevel, "dialect"),
		schema: rawValue(topLevel, "schema"),
		out: rawValue(topLevel, "out"),
		casing: rawValue(topLevel, "casing"),
		migrationsTable: rawValue(nested, "table"),
		migrationsSchema: rawValue(nested, "schema"),
	};
}

function rawValue(text: string, key: string): string | undefined {
	const pattern = new RegExp(
		`(?:^|[\\s,{])["']?${key}["']?\\s*:\\s*(\\[[^\\]]*\\]|"[^"]*"|'[^']*'|\`[^\`]*\`|[\\w.$]+)`,
	);
	const value = pattern.exec(text)?.[1];

	if (value === undefined) return undefined;

	if (/^["'`]/.test(value)) return value.slice(1, -1);

	return value.replace(/\s+/g, " ");
}
