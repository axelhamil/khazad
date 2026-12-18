import { KhazadError, UsageError } from "@packages/kit/errors";
import {
	dependencyNames,
	importObject,
	importUserFile,
	installedPackage,
	resolveFrom as resolveFromRepo,
} from "@packages/kit/repo-modules";
import type { JsonObject } from "@packages/kit/values";
import type { RepoDriver } from "@packages/pg/repo-driver";

interface RepoOrm {
	version: string;
	orm: JsonObject;
	pgCore: JsonObject;
}

export interface RepoDrizzle extends RepoOrm {
	driver: RepoDriver;
	drizzle: (config: JsonObject) => unknown;
	mock: ((config: JsonObject) => unknown) | undefined;
	packageDir: string;
}

export async function loadRepoOrm(packageDir: string): Promise<RepoOrm> {
	const entryPath = resolveFrom("drizzle-orm", packageDir);

	return {
		version: installedPackage("drizzle-orm", packageDir)?.version ?? "unknown",
		orm: await importObject(entryPath),
		pgCore: await importObject(resolveFrom("drizzle-orm/pg-core", packageDir)),
	};
}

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

function parseDriver(value: string): RepoDriver {
	if (value === "node-postgres" || value === "postgres-js" || value === "bun-sql") return value;

	throw new UsageError(`--driver expects node-postgres, postgres-js or bun-sql (got "${value}").`);
}

export function detectDriver(packageDir: string): RepoDriver {
	const dependencies = dependencyNames(packageDir, "drizzle-orm");

	if (dependencies.includes("pg")) return "node-postgres";

	if (dependencies.includes("postgres")) return "postgres-js";

	return "bun-sql";
}

export async function loadSchema(paths: string[], cwd: string): Promise<JsonObject | undefined> {
	if (paths.length === 0) return undefined;

	const modules = await Promise.all(paths.map((path) => importUserFile(path, cwd)));

	return Object.assign({}, ...modules);
}

function resolveFrom(specifier: string, packageDir: string): string {
	return resolveFromRepo(specifier, packageDir, "Drizzle");
}
