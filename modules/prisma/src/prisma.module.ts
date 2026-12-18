import type { Command } from "@packages/kit/command";
import type { Session } from "@packages/pg/connection";
import type { QueryMeasurer } from "./application/ports/query-measurer.port.ts";
import { createPrismaCommand } from "./commands/prisma.ts";
import { prismaEnvCommand } from "./commands/prisma-env.ts";

/** Ports the prisma module needs from the app. */
export interface PrismaDeps {
	measurer: QueryMeasurer;
}

/** The prisma and prisma-env commands, in help order. */
export function createPrismaCommands(deps: PrismaDeps): Command<Session>[] {
	return [createPrismaCommand(deps.measurer), prismaEnvCommand];
}
