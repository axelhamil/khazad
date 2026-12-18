import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { KhazadError, UsageError } from "@packages/kit/errors";
import { isObject, type JsonObject, str } from "@packages/kit/values";
import { bunSqlOptions, extendedOnly, runStatements } from "@packages/pg/connection";
import { SQL } from "bun";
import type { CallSite } from "../domain/call-site.ts";

export type DrizzleDriver = "node-postgres" | "postgres-js" | "bun-sql";

export interface CapturedQuery {
	sql: string;
	params: unknown[];
	location?: CallSite;
}

export interface RepoDrizzle {
	version: string;
	driver: DrizzleDriver;
	orm: JsonObject;
	pgCore: JsonObject;
	drizzle: (config: JsonObject) => unknown;
	mock: ((config: JsonObject) => unknown) | undefined;
	packageDir: string;
}

export interface RepoOrm {
	version: string;
	entryPath: string;
	orm: JsonObject;
	pgCore: JsonObject;
}

/**
 * Loads the repo's own drizzle-orm and pg-core, resolved from the package directory (never from khazad).
 * Contract: throws a KhazadError when drizzle-orm cannot be resolved.
 */
export async function loadRepoOrm(packageDir: string): Promise<RepoOrm> {
	const entryPath = resolveFrom("drizzle-orm", packageDir);

	return {
		version: packageRoot(entryPath, "drizzle-orm")?.version ?? "unknown",
		entryPath,
		orm: await importObject(entryPath),
		pgCore: await importObject(resolveFrom("drizzle-orm/pg-core", packageDir)),
	};
}

/**
 * Loads the repo's own drizzle-orm (resolved from the package directory, never from khazad), its
 * pg-core and the driver entry the package depends on (pg, postgres or Bun SQL).
 * Contract: throws a KhazadError when drizzle-orm or the driver entry cannot be resolved.
 */
export async function loadRepoDrizzle(packageDir: string, forcedDriver: string | undefined): Promise<RepoDrizzle> {
	const driver = forcedDriver ? parseDriver(forcedDriver) : detectDriver(packageDir);
	const { version, orm, pgCore } = await loadRepoOrm(packageDir);
	const driverModule = await importObject(resolveFrom(`drizzle-orm/${driver}`, packageDir));
	const drizzle = driverModule.drizzle;

	if (typeof drizzle !== "function") throw new KhazadError(`drizzle-orm/${driver} exports no drizzle() function.`);

	const mock = Reflect.get(drizzle, "mock");

	return {
		version,
		driver,
		orm,
		pgCore,
		drizzle: (config) => drizzle(config),
		mock: typeof mock === "function" ? (config) => mock(config) : undefined,
		packageDir,
	};
}

function parseDriver(value: string): DrizzleDriver {
	if (value === "node-postgres" || value === "postgres-js" || value === "bun-sql") return value;

	throw new UsageError(`--driver expects node-postgres, postgres-js or bun-sql (got "${value}").`);
}

/**
 * Driver the package uses, read from its package.json: pg, then postgres, else Bun SQL.
 * Contract: throws a UsageError when the directory has no package.json.
 */
export function detectDriver(packageDir: string): DrizzleDriver {
	const manifestPath = join(packageDir, "package.json");

	if (!existsSync(manifestPath))
		throw new UsageError(`no package.json in ${packageDir}: --repo must be the package that depends on drizzle-orm.`);

	const manifest: unknown = JSON.parse(readFileSync(manifestPath, "utf8"));
	const dependencies = isObject(manifest) ? dependencyNames(manifest) : [];

	if (dependencies.includes("pg")) return "node-postgres";

	if (dependencies.includes("postgres")) return "postgres-js";

	return "bun-sql";
}

function dependencyNames(manifest: JsonObject): string[] {
	return ["dependencies", "devDependencies", "peerDependencies"].flatMap((key) => {
		const group = manifest[key];

		return isObject(group) ? Object.keys(group) : [];
	});
}

function resolveFrom(specifier: string, packageDir: string): string {
	const resolved = tryResolve(specifier, packageDir);

	if (!resolved)
		throw new KhazadError(
			`cannot resolve ${specifier} from ${packageDir}: run the repo's install, or point --repo at the package using Drizzle.`,
		);

	return resolved;
}

/**
 * Package entry resolved from a directory the way the repo would, undefined when it cannot be.
 * Contract: only paths inside a node_modules count, so Bun's auto-install fallback to its global
 * cache never passes for the repo's own install.
 */
export function tryResolve(specifier: string, fromDir: string): string | undefined {
	try {
		const resolved = Bun.resolveSync(specifier, fromDir);

		return resolved.includes(`${sep}node_modules${sep}`) ? resolved : undefined;
	} catch {
		return undefined;
	}
}

/**
 * Imports a file the user named (snippet, --schema module): a missing file is a UsageError with the
 * path to check, like `--file`, never a runtime error.
 */
export async function importUserFile(path: string, cwd: string): Promise<JsonObject> {
	const absolute = resolve(cwd, path);

	if (!(await Bun.file(absolute).exists()))
		throw new UsageError(`cannot read ${path}: check the path (relative to ${cwd}).`);

	return importObject(absolute);
}

/** Imports a module and checks it is an object namespace. */
export async function importObject(path: string): Promise<JsonObject> {
	const loaded: unknown = await import(path);

	if (!isObject(loaded)) throw new KhazadError(`cannot load ${path}.`);

	return loaded;
}

export interface PackageRoot {
	dir: string;
	version: string;
	manifest: JsonObject;
}

/**
 * Directory and manifest of the package `name` that owns a resolved entry file, walking up from it.
 * Contract: undefined when no enclosing package.json carries that name.
 */
export function packageRoot(entryPath: string, name: string): PackageRoot | undefined {
	let current = dirname(entryPath);

	while (dirname(current) !== current) {
		const manifestPath = join(current, "package.json");
		const manifest: unknown = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, "utf8")) : undefined;

		if (isObject(manifest) && manifest.name === name)
			return { dir: current, version: str(manifest, "version"), manifest };

		current = dirname(current);
	}

	return undefined;
}

/**
 * Imports and merges the exports of the schema modules given with `--schema`, for `db.query.*`.
 */
export async function loadSchema(paths: string[], cwd: string): Promise<JsonObject | undefined> {
	if (paths.length === 0) return undefined;

	const modules = await Promise.all(paths.map((path) => importUserFile(path, cwd)));

	return Object.assign({}, ...modules);
}

/**
 * Raw connection opened with the repo's own driver, so a run-mode Drizzle instance behaves exactly
 * as in the app. `exec` sends khazad's own statements (BEGIN, SET LOCAL, ROLLBACK) on it; `statement`
 * sends one user statement alone in the extended protocol where the driver allows it (Bun.SQL through
 * `runStatements`, node-postgres with `queryMode: "extended"`, postgres.js `unsafe` without `.simple()`),
 * so the server refuses a text carrying two commands.
 */
export interface RawConnection {
	client: unknown;
	exec(text: string): Promise<void>;
	statement(text: string): Promise<void>;
	close(): Promise<void>;
}

/**
 * Opens one dedicated connection with the repo's driver on the already guarded URL.
 */
export async function openRawConnection(repo: RepoDrizzle, url: string): Promise<RawConnection> {
	if (repo.driver === "bun-sql") return openBunSql(url);

	if (repo.driver === "node-postgres") return openNodePostgres(repo.packageDir, url);

	return openPostgresJs(repo.packageDir, url);
}

async function openBunSql(url: string): Promise<RawConnection> {
	const client = new SQL(bunSqlOptions(url));
	const reserved = await client.reserve();

	return {
		client: extendedOnly(reserved),
		exec: async (text) => {
			await reserved.unsafe(text).simple();
		},
		statement: async (text) => {
			await runStatements(reserved, [text]);
		},
		close: async () => {
			reserved.release();
			await client.close();
		},
	};
}

async function openNodePostgres(packageDir: string, url: string): Promise<RawConnection> {
	const pg = await importObject(resolveFrom("pg", packageDir));
	const ClientClass = isObject(pg.default) ? pg.default.Client : pg.Client;

	if (typeof ClientClass !== "function") throw new KhazadError("the repo's pg module exports no Client.");

	const client: unknown = Reflect.construct(ClientClass, [{ connectionString: url }]);

	await callMethod(client, "connect", []);

	return {
		client,
		exec: async (text) => {
			await callMethod(client, "query", [text]);
		},
		statement: async (text) => {
			await callMethod(client, "query", [{ text, queryMode: "extended" }]);
		},
		close: async () => {
			await callMethod(client, "end", []);
		},
	};
}

async function openPostgresJs(packageDir: string, url: string): Promise<RawConnection> {
	const postgresModule = await importObject(resolveFrom("postgres", packageDir));
	const factory = postgresModule.default;

	if (typeof factory !== "function") throw new KhazadError("the repo's postgres module exports no default factory.");

	const pool: unknown = factory(url, { max: 1, prepare: false });
	const reserved: unknown = await callMethod(pool, "reserve", []);

	return {
		client: reserved,
		exec: async (text) => {
			await callMethod(reserved, "unsafe", [text]);
		},
		statement: async (text) => {
			await callMethod(reserved, "unsafe", [text]);
		},
		close: async () => {
			await callMethod(reserved, "release", []);
			await callMethod(pool, "end", []);
		},
	};
}

async function callMethod(target: unknown, name: string, args: unknown[]): Promise<unknown> {
	const method: unknown = isObject(target) || typeof target === "function" ? Reflect.get(target, name) : undefined;

	if (typeof method !== "function") throw new KhazadError(`driver object has no ${name}() method.`);

	return await Reflect.apply(method, target, args);
}
