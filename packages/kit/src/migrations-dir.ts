import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { UsageError } from "./errors.ts";
import { compareText, isObject } from "./values.ts";

const FOLDER_FILE = "migration.sql";

/**
 * Migration folders of a `<dir>/<name>/migration.sql` layout (Prisma, drizzle-kit v1), sorted by name.
 * Contract: an absent directory gives an empty list; the one ordering every module counts migrations by.
 */
export function migrationFolders(dir: string): string[] {
	if (!existsSync(dir)) return [];

	return readdirSync(dir)
		.filter((name) => existsSync(join(dir, name, FOLDER_FILE)))
		.sort(compareText);
}

/**
 * Tags of a drizzle-kit `meta/_journal.json`, in `idx` order. Undefined when the file is absent or has no
 * `entries` array; a file that is not JSON is a `UsageError`. An entry with no string tag reads as `""`.
 */
export function journalTags(path: string): string[] | undefined {
	if (!existsSync(path)) return undefined;

	const journal = parseJournal(path);
	const entries = isObject(journal) ? journal.entries : undefined;

	if (!Array.isArray(entries)) return undefined;

	return entries
		.map((entry) =>
			isObject(entry) ? { idx: Number(entry.idx), tag: typeof entry.tag === "string" ? entry.tag : "" } : undefined,
		)
		.filter((entry) => entry !== undefined)
		.sort((a, b) => a.idx - b.idx)
		.map(({ tag }) => tag);
}

function parseJournal(path: string): unknown {
	try {
		return JSON.parse(readFileSync(path, "utf8"));
	} catch {
		throw new UsageError(`${path} is not valid JSON`);
	}
}
