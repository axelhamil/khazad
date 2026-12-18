import type { Command } from "@packages/kit/command";
import type { Session } from "@packages/pg/connection";
import type { DdlRenderer } from "./application/ports/ddl-renderer.port.ts";
import { createAuditCommand } from "./commands/audit.ts";
import { probeCommand } from "./commands/probe.ts";
import { statementsCommand } from "./commands/statements.ts";
import { statsCommand } from "./commands/stats.ts";

/** What the health module needs from the rest of the CLI: the Drizzle rendering of an index, for the audit fixes. */
export interface HealthDeps {
	renderer: DdlRenderer;
}

/** The probe, stats, audit and statements commands, in help order. Health reads the catalog only. */
export function createHealthCommands(deps: HealthDeps): Command<Session>[] {
	return [probeCommand, statsCommand, createAuditCommand(deps.renderer), statementsCommand];
}
