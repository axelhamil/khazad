import { KhazadError, UsageError } from "@packages/kit/errors";
import {
	dependencyNames,
	importObject,
	importUserFile,
	packageRoot,
	resolveFrom as resolveFromRepo,
} from "@packages/kit/repo-modules";
import type { JsonObject } from "@packages/kit/values";
import type { RepoDriver } from "@packages/pg/repo-driver";

export type DrizzleDriver = RepoDriver;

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
	const dependencies = dependencyNames(packageDir, "drizzle-orm");

	if (dependencies.includes("pg")) return "node-postgres";

	if (dependencies.includes("postgres")) return "postgres-js";

	return "bun-sql";
}

/**
 * Imports and merges the exports of the schema modules given with `--schema`, for `db.query.*`.
 */
export async function loadSchema(paths: string[], cwd: string): Promise<JsonObject | undefined> {
	if (paths.length === 0) return undefined;

	const modules = await Promise.all(paths.map((path) => importUserFile(path, cwd)));

	return Object.assign({}, ...modules);
}

function resolveFrom(specifier: string, packageDir: string): string {
	return resolveFromRepo(specifier, packageDir, "Drizzle");
}
