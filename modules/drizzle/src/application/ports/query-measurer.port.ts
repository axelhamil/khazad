import type { CommandResult } from "@packages/contract/outputs";
import type { CommandContext, CommandFinding, CommandOutput, OptionSpec } from "@packages/kit/command";
import type { CapturedQuery } from "@packages/kit/query-groups";
import type { Session } from "@packages/pg/connection";
import type { RunSetup } from "@packages/pg/repo-driver";
import type { Ui } from "@packages/tui/ui";

type DrizzleMeasured = Extract<CommandResult<"drizzle">, { measurements: unknown }>;

interface CapturedMeasurement {
	text: string;
	captured: number;
	groups: DrizzleMeasured["groups"];
	measurements: DrizzleMeasured["measurements"];
	findings: CommandFinding[];
}

export interface QueryMeasurer {
	readonly options: OptionSpec;
	readonly setupSeed: number;
	setups(context: CommandContext<Session>): RunSetup[];
	scripts(paths: string[], key: string, context: CommandContext<Session>): RunSetup[];
	measureCaptured(
		context: CommandContext<Session>,
		input: { orm: string; queries: CapturedQuery[]; listed: boolean },
	): Promise<CapturedMeasurement>;
	compareCaptured(
		context: CommandContext<Session>,
		input: { orm: string; before: CapturedQuery; after: CapturedQuery },
	): Promise<CommandOutput & { json: CommandResult<"compare"> }>;
	listCaptured(queries: CapturedQuery[], ui: Ui): { text: string; groups: DrizzleMeasured["groups"] };
}
