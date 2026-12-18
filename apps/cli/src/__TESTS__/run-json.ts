import { parseEnvelope } from "@packages/contract/envelope";
import type { Command } from "@packages/kit/command";
import { isObject, type JsonObject } from "@packages/kit/values";
import type { Session } from "@packages/pg/connection";
import { FIXTURES } from "@packages/test/helpers";
import { runCommand } from "../main.ts";

/**
 * Runs a khazad command with --json from the fixtures directory, checks the envelope and the result
 * against the contract of the command, and returns the result.
 */
export async function runJson(command: Command<Session>, args: string[]): Promise<JsonObject> {
	const { result } = parseEnvelope(JSON.parse(await runCommand(command, [...args, "--json"], FIXTURES)));

	if (!isObject(result)) throw new Error("khazad --json did not return an object result");

	return result;
}
