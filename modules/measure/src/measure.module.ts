import type { Command } from "@packages/kit/command";
import type { Session } from "@packages/pg/connection";
import type { EmittedQuerySource } from "./application/ports/emitted-query-source.port.ts";
import { compareCommand } from "./commands/compare.ts";
import { explainCommand } from "./commands/explain.ts";
import { createInvestigateCommand } from "./commands/investigate.ts";
import { verifyCommand } from "./commands/verify.ts";

/** Ports the measure module needs from the app. */
export interface MeasureDeps {
	emittedQueries: EmittedQuerySource;
}

/** The explain, compare, investigate and verify commands, in help order. */
export function createMeasureCommands(deps: MeasureDeps): Command<Session>[] {
	return [explainCommand, compareCommand, createInvestigateCommand(deps.emittedQueries), verifyCommand];
}
