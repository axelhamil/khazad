import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { KhazadError, UsageError } from "@packages/kit/errors";
import { importObject, tryResolve } from "@packages/kit/repo-modules";
import { isObject, type JsonObject, str } from "@packages/kit/values";
import { findDrizzleConfigs } from "./drizzle-configs.ts";
import { loadKitApi, migrationStatements, resolveCasing } from "./drizzle-kit.ts";
import { loadRepoOrm } from "./drizzle-runtime.ts";

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
const ADVICE_SNAPSHOT_ID = "khazad-advise-index";

/** A btree index to render: schema-qualified table (`public.users`), key columns with their direction. */
export interface IndexToRender {
	repo: string;
	schema: string[];
	candidate: { table: string; columns: { name: string; order: "asc" | "desc" }[] };
	name: string;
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
				call(orm, "is", candidate, pgCore.PgTable) === true && definedName(pgCore, candidate) === input.candidate.table,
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

function definedName(pgCore: JsonObject, table: unknown): string {
	const config = call(pgCore, "getTableConfig", table);

	return isObject(config) ? qualifiedName(config) : "";
}

function qualifiedName(table: JsonObject): string {
	return `${str(table, "schema") || "public"}.${str(table, "name")}`;
}

function withIndex(snapshot: unknown, input: IndexToRender): JsonObject {
	const after = isObject(snapshot) ? structuredClone(snapshot) : {};
	const { indexes, columns } = snapshotTable(after, input.candidate.table);
	const missing = input.candidate.columns.filter((column) => !isObject(columns[column.name]));

	if (missing.length > 0)
		throw new UsageError(
			`the Drizzle table ${input.candidate.table} has no column ${missing.map(({ name }) => name).join(", ")}: is --schema the module of this database?`,
		);

	indexes[input.name] = indexEntry(input);

	return { ...after, id: ADVICE_SNAPSHOT_ID, prevId: str(after, "id") };
}

function snapshotTable(snapshot: JsonObject, name: string): { indexes: JsonObject; columns: JsonObject } {
	const tables = isObject(snapshot.tables) ? Object.values(snapshot.tables).filter(isObject) : [];
	const table = tables.find((entry) => qualifiedName(entry) === name);

	if (!table || !isObject(table.indexes) || !isObject(table.columns))
		throw new KhazadError(`drizzle-kit gave no snapshot of ${name}.`);

	return { indexes: table.indexes, columns: table.columns };
}

function indexEntry(input: IndexToRender): JsonObject {
	return {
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
