import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { KhazadError, UsageError } from "@packages/kit/errors";
import { importObject, tryResolve } from "@packages/kit/repo-modules";
import { isObject, type JsonObject, str } from "@packages/kit/values";
import { findDrizzleConfigs, type ResolvedKit, resolveDrizzleKit } from "./drizzle-facts.ts";
import { loadRepoOrm } from "./drizzle-runtime.ts";

const CASINGS = ["snake_case", "camelCase"];
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
const ADVICE_SNAPSHOT_ID = "khazad-advise-index";

/** The repo's drizzle-kit/api functions khazad calls, with the version and directory of the kit. */
export interface KitApi {
	version: string;
	path: string;
	generateDrizzleJson: (...args: unknown[]) => unknown;
	generateMigration: (...args: unknown[]) => unknown;
}

/** A btree index to render: schema-qualified table (`public.users`), key columns with their direction. */
export interface IndexToRender {
	repo: string;
	schema: string[];
	candidate: { table: string; columns: { name: string; order: "asc" | "desc" }[] };
	name: string;
}

/**
 * The casing drizzle-kit applies: `option` when given (snake_case or camelCase), else the casing of
 * the closest drizzle config of the repo, else none. Contract: throws a UsageError for another value.
 */
export function resolveCasing(option: string | undefined, repoDir: string): string | undefined {
	if (option !== undefined && !CASINGS.includes(option))
		throw new UsageError(`--casing expects snake_case or camelCase (got "${option}").`);

	return option ?? findDrizzleConfigs(repoDir).find((config) => config.casing)?.casing;
}

/**
 * The repo's own drizzle-kit/api (from the package, else the git root).
 * Contract: throws a KhazadError when drizzle-kit is missing or lacks generateDrizzleJson/generateMigration.
 */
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

/**
 * The statements drizzle-kit `generateMigration` returns between two schema states (pgTable maps),
 * each ending with a semicolon. Contract: throws a KhazadError when the kit returns no list.
 */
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

async function migrationStatements(kit: KitApi, previous: unknown, current: unknown): Promise<string[]> {
	const statements: unknown = await kit.generateMigration(previous, current);

	if (!Array.isArray(statements))
		throw new KhazadError(`drizzle-kit ${kit.version} generateMigration returned no list.`);

	return statements.map((statement) => terminated(String(statement)));
}

function terminated(statement: string): string {
	const trimmed = statement.trim();

	return trimmed.endsWith(";") ? trimmed : `${trimmed};`;
}

/**
 * Renders a btree index for the repo's Drizzle table of `candidate.table`, found among the pgTable
 * exports of the `schema` modules (else the schema file of the closest drizzle config): the migration
 * SQL the repo's drizzle-kit generates for it, and the `index("name").on(table.prop, table.prop.desc())`
 * line with the repo's property names (casing of its drizzle config applied).
 * Contract: throws a UsageError when no pgTable matches or a column is not in it.
 */
export async function renderIndexDdl(input: IndexToRender): Promise<{ ddl: string; line: string | null }> {
	const casing = resolveCasing(undefined, input.repo);
	const kit = await loadKitApi(input.repo);
	const { orm, pgCore } = await loadRepoOrm(input.repo);
	const table = await findTable(orm, pgCore, input);
	const before = kit.generateDrizzleJson({ table }, undefined, undefined, casing);
	const statements = await migrationStatements(kit, before, withIndex(before, input));
	const properties = await propertyNames(orm, input.repo, table, casing);

	return { ddl: statements.join("\n"), line: drizzleLine(input, properties) };
}

async function findTable(orm: JsonObject, pgCore: JsonObject, input: IndexToRender): Promise<unknown> {
	const paths = schemaPaths(input);

	for (const path of paths) {
		const exported = Object.values(await importObject(path));
		const value = exported.find(
			(candidate) =>
				call(orm, "is", candidate, pgCore.PgTable) === true &&
				qualifiedName(pgCore, candidate) === input.candidate.table,
		);

		if (value !== undefined) return value;
	}

	throw new UsageError(
		`no pgTable for ${input.candidate.table} in ${paths.join(", ") || "the drizzle config schema"}: pass the module that defines it with --schema.`,
	);
}

function schemaPaths(input: IndexToRender): string[] {
	if (input.schema.length > 0) return input.schema;

	const config = findDrizzleConfigs(input.repo).find((found) => found.schema !== undefined);
	const path = config?.schema ? resolve(dirname(config.path), config.schema) : undefined;

	return path && existsSync(path) ? [path] : [];
}

function qualifiedName(pgCore: JsonObject, table: unknown): string {
	const config = call(pgCore, "getTableConfig", table);

	if (!isObject(config)) return "";

	return `${typeof config.schema === "string" ? config.schema : "public"}.${str(config, "name")}`;
}

function withIndex(snapshot: unknown, input: IndexToRender): JsonObject {
	const after = structuredClone(snapshot);
	const tables = isObject(after) && isObject(after.tables) ? after.tables : {};
	const table = Object.values(tables)
		.filter(isObject)
		.find((entry) => `${optionalText(entry.schema) || "public"}.${optionalText(entry.name)}` === input.candidate.table);

	if (!isObject(after) || !table || !isObject(table.indexes) || !isObject(table.columns))
		throw new KhazadError(`drizzle-kit gave no snapshot of ${input.candidate.table}.`);

	const columns = table.columns;
	const missing = input.candidate.columns.filter((column) => !isObject(columns[column.name]));

	if (missing.length > 0)
		throw new UsageError(
			`the Drizzle table ${input.candidate.table} has no column ${missing.map(({ name }) => name).join(", ")}: is --schema the module of this database?`,
		);

	table.indexes[input.name] = {
		name: input.name,
		columns: input.candidate.columns.map((column) => ({
			expression: column.name,
			isExpression: false,
			asc: column.order === "asc",
			nulls: column.order === "asc" ? "last" : "first",
		})),
		isUnique: false,
		concurrently: false,
		method: "btree",
		with: {},
	};

	return { ...after, id: ADVICE_SNAPSHOT_ID, prevId: str(after, "id") };
}

async function propertyNames(
	orm: JsonObject,
	repo: string,
	table: unknown,
	casing: string | undefined,
): Promise<Map<string, string>> {
	const columns = call(orm, "getTableColumns", table);
	const convert = await casingConverter(repo, casing);
	const names = new Map<string, string>();

	for (const [property, column] of Object.entries(isObject(columns) ? columns : {})) {
		if (!isObject(column)) continue;

		const name = str(column, "name");

		names.set(column.keyAsName === true ? convert(name) : name, property);
	}

	return names;
}

async function casingConverter(repo: string, casing: string | undefined): Promise<(name: string) => string> {
	const path = casing ? tryResolve("drizzle-orm/casing", repo) : undefined;
	const module = path ? await importObject(path) : {};
	const convert = casing === "snake_case" ? module.toSnakeCase : module.toCamelCase;

	if (!casing || typeof convert !== "function") return (name) => name;

	return (name) => String(convert(name));
}

function drizzleLine(input: IndexToRender, properties: Map<string, string>): string {
	const keys = input.candidate.columns.map((column) => {
		const property = properties.get(column.name) ?? column.name;
		const access = IDENTIFIER.test(property) ? `table.${property}` : `table[${JSON.stringify(property)}]`;

		return column.order === "desc" ? `${access}.desc()` : access;
	});

	return `index(${JSON.stringify(input.name)}).on(${keys.join(", ")})`;
}

function call(source: JsonObject, name: string, ...args: unknown[]): unknown {
	const fn = source[name];

	if (typeof fn !== "function") throw new KhazadError(`drizzle-orm has no ${name}(): its version is not supported.`);

	return fn(...args);
}

function optionalText(value: unknown): string {
	return typeof value === "string" ? value : "";
}
