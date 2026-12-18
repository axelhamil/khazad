import type { Command } from "@packages/kit/command";
import type { Session } from "@packages/pg/connection";
import type { EmittedQuerySource } from "./application/ports/emitted-query-source.port.ts";
import { compareCommand } from "./commands/compare.ts";
import { explainCommand } from "./commands/explain.ts";
import { createInvestigateCommand } from "./commands/investigate.ts";

/** Ports the measure module needs from the app. */
export interface MeasureDeps {
	emittedQueries: EmittedQuerySource;
}

/** The explain, compare and investigate commands, in help order. */
export function createMeasureCommands(deps: MeasureDeps): Command<Session>[] {
	return [explainCommand, compareCommand, createInvestigateCommand(deps.emittedQueries)];
}
