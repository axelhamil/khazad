import type { CommandContext } from "@packages/kit/command";
import type { Session } from "@packages/pg/connection";

/** The khazad commands an autopilot stage runs. */
export type StageCommand = "statements" | "investigate" | "advise-index" | "verify" | "report";

/** Runs another khazad command for the autopilot; `apps/cli` binds it to its own commands. */
export interface KhazadCommands {
	/**
	 * The `--json` result of `khazad <name> <args>`, run on the autopilot's context and session (one session,
	 * every unit of work rolled back). Contract: throws what the command throws, a bad argument as `UsageError`.
	 */
	run(context: CommandContext<Session>, name: StageCommand, args: string[]): Promise<unknown>;
}
