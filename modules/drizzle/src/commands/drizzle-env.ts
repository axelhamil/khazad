import { resolve } from "node:path";
import type { CommandResult } from "@packages/contract/outputs";
import { type Command, stringOption } from "@packages/kit/command";
import { UsageError } from "@packages/kit/errors";
import { section, table } from "@packages/kit/format";
import type { Session } from "@packages/pg/connection";
import { type DrizzleConfigFacts, type DrizzleEnv, readDrizzleEnv } from "../services/drizzle-facts.ts";

export const drizzleEnvCommand: Command<Session> = {
	name: "drizzle-env",
	usage: "drizzle-env --repo <package dir>",
	summary: "Drizzle facts of a package read from its installed files (no database): versions, config, capabilities",
	options: {
		repo: { type: "string" },
	},
	help: [
		"  --repo DIR      package that depends on drizzle-orm",
		"  prints          drizzle-orm and drizzle-kit (else from the git root) versions and paths, driver, every",
		"                  drizzle.config.* up to the git root (regex, never imported), migrations format and latest,",
		"                  relations API (rqb v1/v2), pg index builder methods, whether the migrator wraps all pending",
		"                  migrations in one transaction, drizzle-kit/api exports, docs and changelog pointers",
	].join("\n"),
	run: async (context) => {
		const repoDir = stringOption(context.values, "repo");

		if (!repoDir) throw new UsageError("usage: khazad drizzle-env --repo <package dir>");

		const env = await readDrizzleEnv(resolve(context.cwd, repoDir));

		return { text: envText(env), json: env satisfies CommandResult<"drizzle-env"> };
	},
};

function envText(env: DrizzleEnv): string {
	const kit = env.drizzleKit ? `${env.drizzleKit.version} (${env.drizzleKit.path})` : "not installed";
	const packages = table(
		["package", "version"],
		[
			["drizzle-orm", `${env.drizzleOrm.version}, line ${env.drizzleOrm.line} (${env.drizzleOrm.path})`],
			["drizzle-kit", kit],
			["driver", `${env.driver.name}: ${env.driver.package} ${env.driver.version}`],
		],
	);
	const migrations = `${env.migrations.dir}: ${env.migrations.format}, ${env.migrations.count} migrations${
		env.migrations.latest ? `, latest ${env.migrations.latest}` : ""
	}`;
	const relations = `${env.relations.api} (defineRelations( x${env.relations.defineRelations}, relations( x${env.relations.relations})`;

	return [
		section("Packages", packages),
		section("Drizzle config", env.configs.length > 0 ? env.configs.map(configText).join("\n") : "none found"),
		section("Migrations", migrations),
		section("Relations API", relations),
		section("Capabilities (read from installed files)", capabilitiesText(env)),
		section("Docs", env.docs.join("\n")),
	].join("\n");
}

function configText(config: DrizzleConfigFacts): string {
	const fields: [string, string | undefined][] = [
		["dialect", config.dialect],
		["schema", config.schema],
		["out", config.out],
		["casing", config.casing],
		["migrations.table", config.migrationsTable],
		["migrations.schema", config.migrationsSchema],
	];
	const present = fields.filter((field): field is [string, string] => field[1] !== undefined);

	return [config.path, ...present.map(([key, value]) => `  ${key}: ${value}`)].join("\n");
}

function capabilitiesText(env: DrizzleEnv): string {
	const methods = Object.entries(env.capabilities.indexMethods)
		.map(([method, present]) => `${method} ${present ? "yes" : "no"}`)
		.join(", ");
	const api = env.capabilities.kitApi;
	const kitApi = api
		? `generateDrizzleJson ${api.generateDrizzleJson ? "yes" : "no"}, generateMigration ${api.generateMigration ? "yes" : "no"}`
		: "not available";

	return [
		`pg index builder: ${methods}`,
		`migrator: ${env.capabilities.migratorTransaction}`,
		`drizzle-kit/api: ${kitApi}`,
	].join("\n");
}
