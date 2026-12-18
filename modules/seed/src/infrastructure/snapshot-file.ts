import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { type StatsSnapshot, StatsSnapshotSchema } from "@packages/contract/stats-snapshot";
import { UsageError } from "@packages/kit/errors";

/**
 * Reads and validates a snapshot written by `khazad stats --snapshot`.
 * Contract: a missing file, invalid JSON or a snapshot of another version is a UsageError naming the problem.
 */
export function readSnapshotFile(path: string, cwd: string): StatsSnapshot {
	const file = resolve(cwd, path);
	const text = readText(file, path);
	const parsed = StatsSnapshotSchema.safeParse(parseJson(text, path));

	if (parsed.success) return parsed.data;

	const problems = parsed.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`);

	throw new UsageError(`${path} is not a khazad stats snapshot:\n${problems.slice(0, 5).join("\n")}`);
}

function readText(file: string, path: string): string {
	try {
		return readFileSync(file, "utf8");
	} catch {
		throw new UsageError(
			`cannot read snapshot ${path}: --from-stats takes a file written by khazad stats --snapshot, or current.`,
		);
	}
}

function parseJson(text: string, path: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		throw new UsageError(`${path} is not valid JSON: it must be a file written by khazad stats --snapshot.`);
	}
}
