import { resolve } from "node:path";
import type { CommandResult } from "@packages/contract/outputs";
import { type Command, stringOption } from "@packages/kit/command";
import { UsageError } from "@packages/kit/errors";
import { importUserFile } from "@packages/kit/repo-modules";
import { isObject, type JsonObject } from "@packages/kit/values";
import type { Session } from "@packages/pg/connection";
import type { Ui } from "@packages/tui/ui";
import { generateStatements, type KitApi, loadKitApi, resolveCasing } from "../services/drizzle-ddl.ts";
import { migratorTransaction, resolveDrizzleOrm } from "../services/drizzle-facts.ts";
import { loadRepoOrm } from "../services/drizzle-runtime.ts";

export const drizzleDdlCommand: Command<Session> = {
	name: "drizzle-ddl",
	usage: "drizzle-ddl <snippet.ts> --repo <package dir> [--casing snake_case|camelCase]",
	summary: "the migration SQL the repo's own drizzle-kit generates between two schema states (no database)",
	options: {
		repo: { type: "string" },
		casing: { type: "string" },
	},
	help: [
		"  snippet: export default ({ orm, pgCore }) => ({ before: { tableA, ... }, after: { tableA, ... } }); values are",
		"           pgTable definitions (repo table imported by absolute path for before, a copy built with pgCore and",
		"           the new index for after); write it outside the repo",
		"  --repo DIR      package that depends on drizzle-orm; drizzle-kit/api resolved from it, else from the git root",
		"  --casing C      snake_case or camelCase (default: casing of the closest drizzle.config.*, else none)",
		"  prints          the statements drizzle-kit generateMigration returns, flags CONCURRENTLY when the migrator",
		"                  wraps migrations in one transaction; fails when drizzle-kit/api lacks generateDrizzleJson",
		"                  or generateMigration (read drizzle-kit generate output instead)",
	].join("\n"),
	run: async (context) => {
		const snippetPath = context.positionals[0];
		const repoOption = stringOption(context.values, "repo");

		if (!snippetPath || !repoOption)
			throw new UsageError("usage: khazad drizzle-ddl <snippet.ts> --repo <package dir>");

		const repoDir = resolve(context.cwd, repoOption);
		const casing = resolveCasing(stringOption(context.values, "casing"), repoDir);
		const kit = await loadKitApi(repoDir);
		const states = await loadStates(snippetPath, context.cwd, repoDir);
		const statements = await generateStatements(kit, states.before, states.after, casing);
		const warnings = concurrentlyWarnings(statements, repoDir);

		return {
			text: ddlText(context.ui, kit, casing, statements, warnings),
			json: {
				drizzleKit: { version: kit.version, path: kit.path },
				casing: casing ?? null,
				statements,
				warnings,
			} satisfies CommandResult<"drizzle-ddl">,
		};
	},
};

interface SchemaStates {
	before: JsonObject;
	after: JsonObject;
}

async function loadStates(snippetPath: string, cwd: string, repoDir: string): Promise<SchemaStates> {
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

function concurrentlyWarnings(statements: string[], repoDir: string): string[] {
	const concurrent = statements.filter((statement) => /\bconcurrently\b/i.test(statement));

	if (concurrent.length === 0) return [];

	if (migratorTransaction(resolveDrizzleOrm(repoDir).dir) !== "one transaction for all pending migrations") return [];

	return concurrent.map(
		(statement) =>
			`${statement} would fail at migrate: the drizzle-orm migrator runs all pending migrations in one transaction, and CREATE INDEX CONCURRENTLY cannot run in a transaction.`,
	);
}

function ddlText(ui: Ui, kit: KitApi, casing: string | undefined, statements: string[], warnings: string[]): string {
	const header = `drizzle-kit ${kit.version} (${kit.path}), casing: ${casing ?? "none"}`;
	const parts = [header, ui.section("Migration SQL", statements.length > 0 ? statements.join("\n") : "no difference")];

	if (warnings.length > 0) parts.push(ui.section("Warnings", ui.tone(warnings.join("\n"), "warn")));

	return parts.join("\n");
}
