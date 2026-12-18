import type { CommandResult } from "@packages/contract/outputs";
import type { CommandContext, CommandFinding, OptionSpec } from "@packages/kit/command";
import type { CapturedQuery } from "@packages/kit/query-groups";
import type { Session } from "@packages/pg/connection";
import type { Ui } from "@packages/tui/ui";

type PrismaMeasured = Extract<CommandResult<"prisma">, { measurements: unknown }>;

export interface QueryMeasurer {
	readonly options: OptionSpec;
	readonly setupSeed: number;
	setups(context: CommandContext<Session>): { label: string; sql: string }[];
	measureCaptured(
		context: CommandContext<Session>,
		input: { orm: string; queries: CapturedQuery[]; listed: boolean },
	): Promise<{
		text: string;
		captured: number;
		groups: PrismaMeasured["groups"];
		measurements: PrismaMeasured["measurements"];
		findings: CommandFinding[];
	}>;
	listCaptured(queries: CapturedQuery[], ui: Ui): { text: string; groups: PrismaMeasured["groups"] };
}
