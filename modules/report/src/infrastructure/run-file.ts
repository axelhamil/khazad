import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { type Envelope, parseEnvelope } from "@packages/contract/envelope";
import { UsageError } from "@packages/kit/errors";

/**
 * Reads a `khazad --json` run file and validates it against the contract.
 * Contract: throws `UsageError` for a missing file, invalid JSON or a document off the contract.
 */
export function readRunFile(path: string, cwd: string): Envelope {
	const file = resolve(cwd, path);

	if (!existsSync(file)) throw new UsageError(`run file not found: ${path}`);

	try {
		return parseEnvelope(JSON.parse(readFileSync(file, "utf8")));
	} catch (error) {
		throw new UsageError(
			`${path} is not a khazad --json run: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
}
