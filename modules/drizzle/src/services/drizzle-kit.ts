import { KhazadError, UsageError } from "@packages/kit/errors";
import { importObject, importUserFile } from "@packages/kit/repo-modules";
import { isObject, type JsonObject, str } from "@packages/kit/values";
import {
	findDrizzleConfigs,
	migratorTransaction,
	type ResolvedKit,
	resolveDrizzleKit,
	resolveDrizzleOrm,
} from "./drizzle-facts.ts";
import { loadRepoOrm } from "./drizzle-runtime.ts";

const CASINGS = ["snake_case", "camelCase"];

export interface KitApi {
	version: string;
	path: string;
	generateDrizzleJson: (...args: unknown[]) => unknown;
	generateMigration: (...args: unknown[]) => unknown;
}

export function resolveCasing(option: string | undefined, repoDir: string): string | undefined {
	if (option !== undefined && !CASINGS.includes(option))
		throw new UsageError(`--casing expects snake_case or camelCase (got "${option}").`);

	return option ?? findDrizzleConfigs(repoDir).find((config) => config.casing)?.casing;
}

export async function loadKitApi(repoDir: string): Promise<KitApi> {
	const kit = resolveDrizzleKit(repoDir);

	if (!kit) throw new KhazadError(`drizzle-kit is not installed in ${repoDir} nor at its git root.`);

	const api = kit.apiPath ? await importObject(kit.apiPath) : {};
	const { generateDrizzleJson, generateMigration } = api;

	if (typeof generateDrizzleJson !== "function" || typeof generateMigration !== "function")
		throw new KhazadError(missingApiMessage(kit, api));

	return {
		version: kit.root.version,
		path: kit.root.dir,
		generateDrizzleJson: (...args) => generateDrizzleJson(...args),
		generateMigration: (...args) => generateMigration(...args),
	};
}

function missingApiMessage(kit: ResolvedKit, api: JsonObject): string {
	const exported = kit.apiPath
		? `drizzle-kit/api exports: ${Object.keys(api).sort().join(", ")}`
		: `no drizzle-kit/api entry; package exports: ${Object.keys(isObject(kit.root.manifest.exports) ? kit.root.manifest.exports : {}).join(", ")}`;

	return `drizzle-kit ${kit.root.version} (${kit.root.dir}) has no generateDrizzleJson/generateMigration API (${exported}): read the SQL written by drizzle-kit generate instead.`;
}

export async function generateStatements(
	kit: KitApi,
	before: JsonObject,
	after: JsonObject,
	casing: string | undefined,
): Promise<string[]> {
	const previous = kit.generateDrizzleJson(before, undefined, undefined, casing);
	const previousId = isObject(previous) ? str(previous, "id") : "";
	const current = kit.generateDrizzleJson(after, previousId, undefined, casing);

	return migrationStatements(kit, previous, current);
}

export async function migrationStatements(kit: KitApi, previous: unknown, current: unknown): Promise<string[]> {
	const statements: unknown = await kit.generateMigration(previous, current);

	if (!Array.isArray(statements))
		throw new KhazadError(`drizzle-kit ${kit.version} generateMigration returned no list.`);

	return statements.map((statement) => terminated(String(statement)));
}

function terminated(statement: string): string {
	const trimmed = statement.trim();

	return trimmed.endsWith(";") ? trimmed : `${trimmed};`;
}

interface SchemaStates {
	before: JsonObject;
	after: JsonObject;
}

export async function loadStates(snippetPath: string, cwd: string, repoDir: string): Promise<SchemaStates> {
	const { orm, pgCore } = await loadRepoOrm(repoDir);
	const loaded = await importUserFile(snippetPath, cwd);
	const main = loaded.default;

	if (typeof main !== "function")
		throw new UsageError(`${snippetPath} must export default a function ({ orm, pgCore }) => ({ before, after }).`);

	const result: unknown = await main({ orm, pgCore });

	if (!isObject(result) || !isObject(result.before) || !isObject(result.after))
		throw new UsageError(
			`${snippetPath} must return { before: { table, ... }, after: { table, ... } } with pgTable values.`,
		);

	return { before: result.before, after: result.after };
}

export function concurrentlyWarnings(statements: string[], repoDir: string): string[] {
	const concurrent = statements.filter((statement) => /\bconcurrently\b/i.test(statement));

	if (concurrent.length === 0) return [];

	if (migratorTransaction(resolveDrizzleOrm(repoDir).dir) !== "one transaction for all pending migrations") return [];

	return concurrent.map(
		(statement) =>
			`${statement} would fail at migrate: the drizzle-orm migrator runs all pending migrations in one transaction, and CREATE INDEX CONCURRENTLY cannot run in a transaction.`,
	);
}
