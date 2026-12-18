import { resolve } from "node:path";
import type { CommandResult } from "@packages/contract/outputs";
import { type Command, stringOption } from "@packages/kit/command";
import { UsageError } from "@packages/kit/errors";
import type { Session } from "@packages/pg/connection";
import type { Ui } from "@packages/tui/ui";
import { type PrismaEnv, readPrismaEnv } from "../services/prisma-facts.ts";
import type { InstalledPackage } from "../services/prisma-runtime.ts";

export const prismaEnvCommand: Command<Session> = {
	name: "prisma-env",
	usage: "prisma-env --repo <package dir> [--schema schema.prisma]",
	summary: "Prisma facts of a package read from its installed files (no database): versions, schema, adapter",
	options: {
		repo: { type: "string" },
		schema: { type: "string" },
	},
	help: [
		"  --repo DIR      package that depends on @prisma/client",
		"  --schema FILE   the schema.prisma (or folder) when it is not found from prisma.config.ts or prisma/",
		"  prints          @prisma/client, prisma, @prisma/adapter-pg and pg versions and paths, the datasource provider,",
		"                  the schema (prisma.config.ts, package.json prisma.schema, prisma/), its client generator and",
		"                  generated client, the migrations folder and latest, and whether prisma --run can bind the client",
	].join("\n"),
	run: async (context) => {
		const repoDir = stringOption(context.values, "repo");

		if (!repoDir) throw new UsageError("usage: khazad prisma-env --repo <package dir>");

		const schema = stringOption(context.values, "schema");
		const env = readPrismaEnv(resolve(context.cwd, repoDir), schema ? resolve(context.cwd, schema) : undefined);

		return { text: envText(env, context.ui), json: env satisfies CommandResult<"prisma-env"> };
	},
};

function envText(env: PrismaEnv, ui: Ui): string {
	const packages = ui.table(
		["package", "version"],
		[
			["@prisma/client", installed(env.client)],
			["prisma", installed(env.cli)],
			["@prisma/adapter-pg", installed(env.adapter)],
			["pg", installed(env.pg)],
		],
	);
	const schema = [
		`${env.schema.path}: ${env.schema.files} file(s), ${env.schema.models} model(s), provider ${env.provider ?? "unknown"}`,
		`config: ${env.schema.config ?? "none"}`,
		`generator: ${env.generator.provider}, output ${env.generator.output ?? "default"}`,
		`client: ${env.generator.client}`,
	].join("\n");
	const migrations = `${env.migrations.dir}: ${env.migrations.count} migrations${
		env.migrations.latest ? `, latest ${env.migrations.latest}` : ""
	}`;

	return [
		ui.section("Packages", packages),
		ui.section("Schema", schema),
		ui.section("Migrations", migrations),
		ui.section("prisma --run", `${env.run.supported ? "yes" : "no"}: ${env.run.reason}`),
	].join("\n");
}

function installed(found: InstalledPackage | undefined): string {
	return found ? `${found.version} (${found.path})` : "not installed";
}
