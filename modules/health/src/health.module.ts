import type { Command } from "@packages/kit/command";
import type { Session } from "@packages/pg/connection";
import { auditCommand } from "./commands/audit.ts";
import { probeCommand } from "./commands/probe.ts";
import { statementsCommand } from "./commands/statements.ts";
import { statsCommand } from "./commands/stats.ts";

/** The probe, stats, audit and statements commands, in help order. Health reads the catalog only: no port. */
export function createHealthCommands(): Command<Session>[] {
	return [probeCommand, statsCommand, auditCommand, statementsCommand];
}
