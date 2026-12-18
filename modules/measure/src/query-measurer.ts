import type { CommandContext, OptionSpec } from "@packages/kit/command";
import type { CapturedQuery } from "@packages/kit/query-groups";
import type { Session } from "@packages/pg/connection";
import type { RunSetup } from "@packages/pg/repo-driver";
import type { Ui } from "@packages/tui/ui";
import {
	type CapturedMeasurement,
	compareCaptured,
	listCaptured,
	measureCaptured,
	type StatementGroup,
} from "./captured-measurer.ts";
import { SETUP_SEED } from "./infrastructure/measure.ts";
import { MEASURE_OPTIONS, readSetups, setupScripts } from "./services/query-input.ts";

/**
 * What an ORM module needs to measure the SQL its snippets send: the measurement options it must
 * accept, the setup scripts and seed of a run, then every statement grouped (N+1 flagged) and explained
 * or compared, a `{ before, after }` pair compared, or the statements listed unmeasured (--sql-only).
 * Modules that use it declare their own copy of this interface in `application/ports/`.
 */
export interface QueryMeasurer {
	readonly options: OptionSpec;
	readonly setupSeed: number;
	setups(context: CommandContext<Session>): RunSetup[];
	scripts(paths: string[], key: string, context: CommandContext<Session>): RunSetup[];
	measureCaptured(
		context: CommandContext<Session>,
		input: { orm: string; queries: CapturedQuery[]; listed: boolean },
	): Promise<CapturedMeasurement>;
	compareCaptured: typeof compareCaptured;
	listCaptured(queries: CapturedQuery[], ui: Ui): { text: string; groups: StatementGroup[] };
}

/** The measure module's QueryMeasurer, bound by the app to the ports of other modules. */
export const queryMeasurer: QueryMeasurer = {
	options: MEASURE_OPTIONS,
	setupSeed: SETUP_SEED,
	setups: (context) => readSetups(context.values, "setup", context.cwd),
	scripts: (paths, key, context) => setupScripts(paths, key, context.cwd),
	measureCaptured,
	compareCaptured,
	listCaptured,
};
