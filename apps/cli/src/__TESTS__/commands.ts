import type { Command } from "@packages/kit/command";
import type { Session } from "@packages/pg/connection";
import { COMMANDS } from "../cli.container.ts";

function commandNamed(name: string): Command<Session> {
	const command = COMMANDS.find((candidate) => candidate.name === name);

	if (!command) throw new Error(`no command ${name} in the container`);

	return command;
}

export const adviseIndexCommand = commandNamed("advise-index");
export const agentsCommand = commandNamed("agents");
export const autopilotCommand = commandNamed("autopilot");
export const auditCommand = commandNamed("audit");
export const baselineCommand = commandNamed("baseline");
export const compareCommand = commandNamed("compare");
export const diffCommand = commandNamed("diff");
export const drizzleCommand = commandNamed("drizzle");
export const drizzleDdlCommand = commandNamed("drizzle-ddl");
export const drizzleEnvCommand = commandNamed("drizzle-env");
export const explainCommand = commandNamed("explain");
export const initCommand = commandNamed("init");
export const installCommand = commandNamed("install");
export const investigateCommand = commandNamed("investigate");
export const migrationsCommand = commandNamed("migrations");
export const reportCommand = commandNamed("report");
export const prismaCommand = commandNamed("prisma");
export const prismaEnvCommand = commandNamed("prisma-env");
export const probeCommand = commandNamed("probe");
export const rulesCommand = commandNamed("rules");
export const securityCommand = commandNamed("security");
export const seedCommand = commandNamed("seed");
export const statementsCommand = commandNamed("statements");
export const statsCommand = commandNamed("stats");
export const verifyCommand = commandNamed("verify");
