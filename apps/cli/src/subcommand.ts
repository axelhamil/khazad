import type { Command, CommandContext } from "@packages/kit/command";
import { plainUi } from "@packages/tui/ui";
import { parseCommandArgs } from "./command-args.ts";

/**
 * Runs `command` with `args` inside the context of the command that calls it (the autopilot stages): same
 * session, working directory and progress, its own options parsed strictly, plain text.
 * Contract: returns the `--json` result; a bad argument is a `UsageError`, anything else throws as the command does.
 */
export async function runSubcommand<TSession>(
	command: Command<TSession>,
	context: CommandContext<TSession>,
	args: string[],
): Promise<unknown> {
	const output = await command.run({ ...context, ...parseCommandArgs(command, args), ui: plainUi });

	return output.json;
}
