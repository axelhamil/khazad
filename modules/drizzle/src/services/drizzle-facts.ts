import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { CommandResult } from "@packages/contract/outputs";
import { KhazadError } from "@packages/kit/errors";
import { journalTags, migrationFolders } from "@packages/kit/migrations-dir";
import { importObject, type PackageRoot, packageRoot, tryResolve } from "@packages/kit/repo-modules";
import type { JsonObject } from "@packages/kit/values";
import type { RepoDriver } from "@packages/pg/repo-driver";
import { findGitRoot } from "@packages/pg/url";
import { type InstalledPackage, installedPackage } from "../installed-packages.ts";
import { detectDriver } from "./drizzle-runtime.ts";

const CONFIG_NAMES = ["drizzle.config.ts", "drizzle.config.js", "drizzle.config.mjs", "drizzle.config.json"];
const INDEX_METHODS = ["concurrently", "using", "where", "with", "include", "nullsFirst", "op"];
const INDEX_DECLARATIONS = ["pg-core/indexes.d.ts", "pg-core/columns/common.d.ts"];
const SKIPPED_DIRS = new Set(["node_modules", "dist", ".git"]);
const DRIVER_PACKAGES: Record<RepoDriver, string> = {
	"node-postgres": "pg",
	"postgres-js": "postgres",
	"bun-sql": "bun",
};

export type DrizzleEnv = CommandResult<"drizzle-env">;

export type DrizzleConfigFacts = DrizzleEnv["configs"][number];

export async function readDrizzleEnv(packageDir: string): Promise<DrizzleEnv> {
	const orm = resolveDrizzleOrm(packageDir);
	const kit = resolveDrizzleKit(packageDir);
	const configs = findDrizzleConfigs(packageDir);
	const driver = detectDriver(packageDir);

	return {
		drizzleOrm: { version: orm.version, path: orm.dir, line: versionLine(orm.version) },
		drizzleKit: kit ? { version: kit.root.version, path: kit.root.dir } : undefined,
		driver: { name: driver, package: DRIVER_PACKAGES[driver], version: driverVersion(driver, packageDir) },
		configs,
		migrations: readMigrations(packageDir, configs[0]),
		relations: countRelations(packageDir),
		capabilities: {
			indexMethods: indexMethods(orm.dir),
			migratorTransaction: migratorTransaction(orm.dir),
			kitApi: kit?.apiPath ? await kitApiExports(kit.apiPath) : undefined,
		},
		docs: docsHints(orm.version, kit?.root.version),
	};
}

export function resolveDrizzleOrm(packageDir: string): InstalledPackage {
	const orm = installedPackage("drizzle-orm", packageDir);

	if (!orm)
		throw new KhazadError(
			`cannot resolve drizzle-orm from ${packageDir}: run the repo's install, or point --repo at the package using Drizzle.`,
		);

	return orm;
}

export interface ResolvedKit {
	root: PackageRoot;
	apiPath: string | undefined;
}

export function resolveDrizzleKit(packageDir: string): ResolvedKit | undefined {
	const gitRoot = findGitRoot(packageDir);
	const origins = gitRoot && gitRoot !== packageDir ? [packageDir, gitRoot] : [packageDir];

	for (const origin of origins) {
		const apiPath = tryResolve("drizzle-kit/api", origin);
		const entry = apiPath ?? tryResolve("drizzle-kit", origin);
		const root = entry ? packageRoot(entry, "drizzle-kit") : undefined;

		if (root) return { root, apiPath };
	}

	return undefined;
}

function versionLine(version: string): string {
	const major = version.split(".")[0] ?? "?";
	const tag = /-([a-z]+)/i.exec(version)?.[1];

	return tag ? `${major}.x ${tag}` : `${major}.x`;
}

function driverVersion(driver: RepoDriver, packageDir: string): string {
	if (driver === "bun-sql") return Bun.version;

	return installedPackage(DRIVER_PACKAGES[driver], packageDir)?.version ?? "not installed";
}

export function findDrizzleConfigs(packageDir: string): DrizzleConfigFacts[] {
	const stop = findGitRoot(packageDir) ?? packageDir;
	const configs: DrizzleConfigFacts[] = [];
	let current = packageDir;

	while (true) {
		configs.push(...configsIn(current));

		if (current === stop || dirname(current) === current) return configs;

		current = dirname(current);
	}
}

function configsIn(dir: string): DrizzleConfigFacts[] {
	return CONFIG_NAMES.map((name) => join(dir, name))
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

function readMigrations(packageDir: string, config: DrizzleConfigFacts | undefined): DrizzleEnv["migrations"] {
	const literalOut =
		config?.out && !config.out.startsWith("[") && !config.out.includes("process.") ? config.out : undefined;
	const dir = config && literalOut ? resolve(dirname(config.path), literalOut) : join(packageDir, "drizzle");

	if (!existsSync(dir)) return { dir, format: "missing", count: 0 };

	const journal = journalTags(join(dir, "meta", "_journal.json"));

	if (journal) return { dir, format: "journal", count: journal.length, latest: journal[journal.length - 1] };

	const folders = migrationFolders(dir);

	if (folders.length > 0) return { dir, format: "folders", count: folders.length, latest: folders[folders.length - 1] };

	return { dir, format: "none", count: 0 };
}

function countRelations(packageDir: string): DrizzleEnv["relations"] {
	let defineRelations = 0;
	let relations = 0;

	for (const path of typescriptFiles(packageDir)) {
		const text = readFileSync(path, "utf8");

		defineRelations += text.match(/\bdefineRelations\(/g)?.length ?? 0;
		relations += text.match(/(?<![\w$])relations\(/g)?.length ?? 0;
	}

	return { defineRelations, relations, api: relationsApi(defineRelations, relations) };
}

function relationsApi(defineRelations: number, relations: number): string {
	if (defineRelations > 0 && relations > 0) return "both rqb v2 and rqb v1";

	if (defineRelations > 0) return "rqb v2";

	return relations > 0 ? "rqb v1" : "none";
}

function typescriptFiles(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const path = join(dir, entry.name);

		if (entry.isDirectory()) return SKIPPED_DIRS.has(entry.name) ? [] : typescriptFiles(path);

		return entry.isFile() && entry.name.endsWith(".ts") ? [path] : [];
	});
}

function indexMethods(ormDir: string): Record<string, boolean> {
	const declarations = INDEX_DECLARATIONS.map((file) => join(ormDir, file))
		.filter((path) => existsSync(path) && statSync(path).isFile())
		.map((path) => readFileSync(path, "utf8"))
		.join("\n");

	return Object.fromEntries(
		INDEX_METHODS.map((method) => [method, new RegExp(`^\\s+${method}\\(`, "m").test(declarations)]),
	);
}

export function migratorTransaction(ormDir: string): DrizzleEnv["capabilities"]["migratorTransaction"] {
	const path = join(ormDir, "pg-core", "dialect.js");

	if (!existsSync(path)) return "unknown";

	const source = readFileSync(path, "utf8");
	const start = /^ +(async\s+)?migrate\(/m.exec(source);

	if (!start) return "unknown";

	const rest = source.slice(start.index + start[0].length);
	const nextMethod = rest.search(/^ {2}(async\s+)?[\w$]+\([^)]*\)\s*\{/m);
	const body = nextMethod > 0 ? rest.slice(0, nextMethod) : rest;

	return body.includes("session.transaction(") ? "one transaction for all pending migrations" : "not wrapped";
}

async function kitApiExports(apiPath: string): Promise<{ generateDrizzleJson: boolean; generateMigration: boolean }> {
	const api: JsonObject = await importObject(apiPath).catch(() => ({}));

	return {
		generateDrizzleJson: typeof api.generateDrizzleJson === "function",
		generateMigration: typeof api.generateMigration === "function",
	};
}

function docsHints(ormVersion: string, kitVersion: string | undefined): string[] {
	const changelogs = "https://raw.githubusercontent.com/drizzle-team/drizzle-orm/main/changelogs";
	const hints = ["context7 /drizzle-team/drizzle-orm-docs", `${changelogs}/drizzle-orm/${ormVersion}.md`];

	if (kitVersion) hints.push(`${changelogs}/drizzle-kit/${kitVersion}.md`);

	return hints;
}
