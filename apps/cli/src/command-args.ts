import { parseArgs } from "node:util";
import type { Command, OptionSpec, OptionValues } from "@packages/kit/command";
import { describeError, UsageError } from "@packages/kit/errors";

/** The options and positionals read from a command line. */
export interface CommandArgs {
	values: OptionValues;
	positionals: string[];
}

/**
 * Parses `args` strictly against the options of `command`, over the `shared` ones every command takes.
 * Contract: a bad argument is a `UsageError` that ends with the usage of the command.
 */
export function parseCommandArgs<TSession>(
	command: Command<TSession>,
	args: string[],
	shared: OptionSpec = {},
): CommandArgs {
	try {
		return parseArgs({ args, options: { ...shared, ...command.options }, allowPositionals: true, strict: true });
	} catch (error) {
		throw new UsageError(`${describeError(error)}\nusage: khazad ${command.usage}`);
	}
}
