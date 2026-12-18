import type { Command } from "@packages/kit/command";
import type { Session } from "@packages/pg/connection";
import { type AdviseIndexDeps, createAdviseIndexCommand } from "./commands/advise-index.ts";

/** Ports the index advisor needs from the app: measure, the index catalog, Drizzle and Prisma DDL and snippets. */
export type IndexAdvisorDeps = AdviseIndexDeps;

/** The advise-index command. */
export function createIndexAdvisorCommands(deps: IndexAdvisorDeps): Command<Session>[] {
	return [createAdviseIndexCommand(deps)];
}
