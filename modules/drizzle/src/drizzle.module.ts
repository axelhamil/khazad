import type { Command } from "@packages/kit/command";
import type { Session } from "@packages/pg/connection";
import type { QueryMeasurer } from "./application/ports/query-measurer.port.ts";
import { createDrizzleCommand } from "./commands/drizzle.ts";
import { drizzleDdlCommand } from "./commands/drizzle-ddl.ts";
import { drizzleEnvCommand } from "./commands/drizzle-env.ts";

/** Ports the drizzle module needs from the app. */
export interface DrizzleDeps {
	measurer: QueryMeasurer;
}

/** The drizzle, drizzle-env and drizzle-ddl commands, in help order. */
export function createDrizzleCommands(deps: DrizzleDeps): Command<Session>[] {
	return [createDrizzleCommand(deps.measurer), drizzleEnvCommand, drizzleDdlCommand];
}
