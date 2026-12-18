import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { KhazadError } from "@packages/kit/errors";
import { importObject, type PackageRoot, packageRoot, tryResolve } from "@packages/kit/repo-modules";
import { isObject, type JsonObject, str } from "@packages/kit/values";
import { findGitRoot } from "@packages/pg/url";
import { type DrizzleDriver, detectDriver } from "./drizzle-runtime.ts";

const CONFIG_NAMES = ["drizzle.config.ts", "drizzle.config.js", "drizzle.config.mjs", "drizzle.config.json"];
const INDEX_METHODS = ["concurrently", "using", "where", "with", "include", "nullsFirst", "op"];
const INDEX_DECLARATIONS = ["pg-core/indexes.d.ts", "pg-core/columns/common.d.ts"];
const SKIPPED_DIRS = new Set(["node_modules", "dist", ".git"]);
const DRIVER_PACKAGES: Record<DrizzleDriver, string> = {
	"node-postgres": "pg",
	"postgres-js": "postgres",
	"bun-sql": "bun",
};

export type MigratorTransaction = "one transaction for all pending migrations" | "not wrapped" | "unknown";

interface InstalledPackage {
	version: string;
	path: string;
}

export interface DrizzleConfigFacts {
	path: string;
	dialect?: string;
	schema?: string;
	out?: string;
	casing?: string;
	migrationsTable?: string;
	migrationsSchema?: string;
}

interface MigrationsFacts {
	dir: string;
	format: "journal" | "folders" | "none" | "missing";
	count: number;
	latest?: string;
}

export interface DrizzleEnv {
	drizzleOrm: InstalledPackage & { line: string };
	drizzleKit: InstalledPackage | undefined;
	driver: { name: DrizzleDriver; package: string; version: string };
	configs: DrizzleConfigFacts[];
	migrations: MigrationsFacts;
	relations: { defineRelations: number; relations: number; api: string };
	capabilities: {
		indexMethods: Record<string, boolean>;
		migratorTransaction: MigratorTransaction;
		kitApi: { generateDrizzleJson: boolean; generateMigration: boolean } | undefined;
	};
	docs: string[];
}

/**
 * Drizzle facts of a package read from its installed files, never from its code at runtime
 * (drizzle configs are parsed by regex, not imported). Only drizzle-kit/api is imported, to list its exports.
 * Contract: throws a KhazadError only when drizzle-orm cannot be resolved from the package; any other
 * missing piece is reported as absent.
 */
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

/**
 * Root of the drizzle-orm the package resolves.
 * Contract: throws a KhazadError when it cannot be resolved.
 */
export function resolveDrizzleOrm(packageDir: string): PackageRoot {
	const entry = tryResolve("drizzle-orm", packageDir);
	const root = entry ? packageRoot(entry, "drizzle-orm") : undefined;

	if (!root)
		throw new KhazadError(
			`cannot resolve drizzle-orm from ${packageDir}: run the repo's install, or point --repo at the package using Drizzle.`,
		);

	return root;
}

export interface ResolvedKit {
	root: PackageRoot;
	apiPath: string | undefined;
}

/**
 * drizzle-kit resolved from the package, else from the git root (monorepos keep it there).
 * Contract: undefined when drizzle-kit is not installed; apiPath undefined when it exports no `./api`.
 */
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

/** "0.x", "1.x" and the prerelease tag when there is one ("1.0.0-rc.6" gives "1.x rc"). */
function versionLine(version: string): string {
	const major = version.split(".")[0] ?? "?";
	const tag = /-([a-z]+)/i.exec(version)?.[1];

	return tag ? `${major}.x ${tag}` : `${major}.x`;
}

function driverVersion(driver: DrizzleDriver, packageDir: string): string {
	if (driver === "bun-sql") return Bun.version;

	const name = DRIVER_PACKAGES[driver];
	const entry = tryResolve(name, packageDir);

	return (entry ? packageRoot(entry, name)?.version : undefined) ?? "not installed";
}

/**
 * Every drizzle config from the package up to the git root, closest first, values extracted by regex.
 */
export function findDrizzleConfigs(packageDir: string): DrizzleConfigFacts[] {
	const stop = findGitRoot(packageDir) ?? packageDir;
	const configs: DrizzleConfigFacts[] = [];
	let current = packageDir;

	while (true) {
		for (const name of CONFIG_NAMES) {
			const path = join(current, name);

			if (existsSync(path)) configs.push(parseConfig(path, readFileSync(path, "utf8")));
		}

		if (current === stop || dirname(current) === current) return configs;

		current = dirname(current);
	}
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

function readMigrations(packageDir: string, config: DrizzleConfigFacts | undefined): MigrationsFacts {
	const literalOut =
		config?.out && !config.out.startsWith("[") && !config.out.includes("process.") ? config.out : undefined;
	const dir = config && literalOut ? resolve(dirname(config.path), literalOut) : join(packageDir, "drizzle");

	if (!existsSync(dir)) return { dir, format: "missing", count: 0 };

	const journal = readJournal(join(dir, "meta", "_journal.json"));

	if (journal) return { dir, format: "journal", count: journal.length, latest: journal[journal.length - 1] };

	const folders = readdirSync(dir)
		.filter((name) => existsSync(join(dir, name, "migration.sql")))
		.sort();

	if (folders.length > 0) return { dir, format: "folders", count: folders.length, latest: folders[folders.length - 1] };

	return { dir, format: "none", count: 0 };
}

function readJournal(path: string): string[] | undefined {
	if (!existsSync(path)) return undefined;

	const journal: unknown = JSON.parse(readFileSync(path, "utf8"));
	const entries = isObject(journal) ? journal.entries : undefined;

	if (!Array.isArray(entries)) return undefined;

	return entries.map((entry) => (isObject(entry) ? str(entry, "tag") : ""));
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

/**
 * Whether the pg migrator of the installed drizzle-orm runs all pending migrations inside one
 * `session.transaction(...)`, read from `pg-core/dialect.js`; "unknown" when the file or method is not found.
 */
export function migratorTransaction(ormDir: string): MigratorTransaction {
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
