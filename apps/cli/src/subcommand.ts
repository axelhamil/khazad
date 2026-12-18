import { parseArgs } from "node:util";
import type { Command, CommandContext } from "@packages/kit/command";
import { describeError, UsageError } from "@packages/kit/errors";
import { plainUi } from "@packages/tui/ui";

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
	const output = await command.run({ ...context, ...parsed(command, args), ui: plainUi });

	return output.json;
}

function parsed<TSession>(command: Command<TSession>, args: string[]) {
	try {
		return parseArgs({ args, options: command.options, allowPositionals: true, strict: true });
	} catch (error) {
		throw new UsageError(`${describeError(error)}\nusage: khazad ${command.usage}`);
	}
}
