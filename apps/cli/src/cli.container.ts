import { type AutopilotDeps, createAutopilotCommands } from "@modules/autopilot/autopilot.module";
import { createDrizzleCommands } from "@modules/drizzle/drizzle.module";
import { installedPackage } from "@modules/drizzle/installed-packages";
import { renderIndexDdl } from "@modules/drizzle/services/drizzle-ddl";
import { captureStatements, drizzleSummary } from "@modules/drizzle/services/emitted-statements";
import { catalogSecurity } from "@modules/health/catalog-security";
import { createHealthCommands } from "@modules/health/health.module";
import { createIndexAdvisorCommands, type IndexAdvisorDeps } from "@modules/index-advisor/index-advisor.module";
import type { EmittedQuerySource } from "@modules/measure/application/ports/emitted-query-source.port";
import { indexMeasurer } from "@modules/measure/index-measurer";
import { createMeasureCommands } from "@modules/measure/measure.module";
import { queryMeasurer } from "@modules/measure/query-measurer";
import { createMigrationLintCommands } from "@modules/migration-lint/migration-lint.module";
import { migrationSecurity } from "@modules/migration-lint/security-lint";
import { createPrismaCommands } from "@modules/prisma/prisma.module";
import { capturePrismaStatements } from "@modules/prisma/services/emitted-statements";
import { renderPrismaIndex } from "@modules/prisma/services/prisma-ddl";
import { createReportCommands } from "@modules/report/report.module";
import { createSecurityCommands } from "@modules/security/security.module";
import { createSeedCommands } from "@modules/seed/seed.module";
import { resolveStateDir } from "@modules/state/infrastructure/state-dir";
import { recordRun } from "@modules/state/services/run-recorder";
import { createStateCommands } from "@modules/state/state.module";
import type { Command } from "@packages/kit/command";
import { readIndexKeys, readPartitionRoots } from "@packages/pg/catalog";
import type { Session } from "@packages/pg/connection";
import { initCommand } from "./commands/init.ts";
import { agentsInstallCommand, installCommand } from "./commands/install.ts";
import { mcpCommand } from "./commands/mcp.ts";
import { rulesCommand } from "./commands/rules.ts";
import { KHAZAD_ARGV } from "./package-root.ts";
import { runSubcommand } from "./subcommand.ts";

const HELP_ORDER = [
	"probe",
	"stats",
	"explain",
	"compare",
	"audit",
	"statements",
	"drizzle",
	"drizzle-env",
	"drizzle-ddl",
	"security",
	"prisma",
	"prisma-env",
	"investigate",
	"advise-index",
	"verify",
	"autopilot",
	"migrations",
	"report",
	"baseline",
	"diff",
	"seed",
	"install",
	"agents",
	"mcp",
	"rules",
	"init",
];

const emittedQueries: EmittedQuerySource = {
	capture: (input) => captureStatements(queryMeasurer, input),
	environment: drizzleSummary,
};

const indexAdvisor: IndexAdvisorDeps = {
	measurer: indexMeasurer,
	catalog: {
		list: (session, tables) => session.transaction("read", (tx) => readIndexKeys(tx, tables)),
		partitionRoots: (session, tables) => session.transaction("read", (tx) => readPartitionRoots(tx, tables)),
	},
	renderers: { drizzle: { render: renderIndexDdl }, prisma: { render: renderPrismaIndex } },
	emittedQueries: {
		drizzle: emittedQueries,
		prisma: { capture: (input) => capturePrismaStatements(queryMeasurer, input) },
	},
};

const autopilot: AutopilotDeps = {
	commands: { run: (context, name, args) => runSubcommand(commandNamed(name), context, args) },
	state: {
		dir: resolveStateDir,
		recordVerdict: (dir, statement, verdict) => {
			recordRun(dir, { command: "autopilot", findings: [], statements: [statement], verdicts: [verdict] });
		},
	},
	host: {
		env: process.env,
		khazad: KHAZAD_ARGV,
		notice: (text) => void process.stderr.write(`${text}\n`),
	},
};

/** The command named `name`. Contract: throws when the container has none, a wiring bug rather than bad input. */
export function commandNamed(name: string): Command<Session> {
	const command = COMMANDS.find((candidate) => candidate.name === name);

	if (!command) throw new Error(`no command ${name} in the container`);

	return command;
}

/**
 * Sorts commands by `order`, the order of `khazad --help` (the public contract).
 * Contract: throws when a command is not listed or a listed name has no command, so a forgotten
 * entry fails at load instead of reordering the help.
 */
export function orderForHelp<TSession>(commands: Command<TSession>[], order: readonly string[]): Command<TSession>[] {
	const names = new Set(commands.map(({ name }) => name));
	const unlisted = commands.find(({ name }) => !order.includes(name));
	const stale = order.find((name) => !names.has(name));

	if (unlisted) throw new Error(`command "${unlisted.name}" is not in HELP_ORDER of apps/cli/src/cli.container.ts`);

	if (stale) throw new Error(`HELP_ORDER lists "${stale}" but no module provides that command`);

	return [...commands].sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
}

/** Every command with its ports bound, in the order `khazad --help` lists them. */
export const COMMANDS: Command<Session>[] = orderForHelp(
	[
		...createHealthCommands({ renderer: { render: renderIndexDdl } }),
		...createMeasureCommands({ emittedQueries }),
		...createDrizzleCommands({ measurer: queryMeasurer }),
		...createSecurityCommands({
			packages: { resolve: installedPackage },
			migrations: migrationSecurity,
			catalog: catalogSecurity,
		}),
		...createPrismaCommands({ measurer: queryMeasurer }),
		...createIndexAdvisorCommands(indexAdvisor),
		...createAutopilotCommands(autopilot),
		...createMigrationLintCommands(),
		...createReportCommands(),
		...createStateCommands(),
		...createSeedCommands(),
		installCommand,
		agentsInstallCommand,
		mcpCommand,
		rulesCommand,
		initCommand,
	],
	HELP_ORDER,
);
