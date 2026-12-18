import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { UsageError } from "@packages/kit/errors";
import { compareText, isObject } from "@packages/kit/values";
import type { MigrationSource } from "../domain/migration-review.ts";

const JOURNAL = join("meta", "_journal.json");
const V1_FILE = "migration.sql";

export function readMigrations(dir: string, cwd: string): MigrationSource[] {
	const root = resolve(cwd, dir);

	if (!existsSync(root) || !statSync(root).isDirectory())
		throw new UsageError(
			`no migrations directory ${dir}: pass [dir] or set drizzle.migrations in khazad.config.ts (default ./drizzle)`,
		);

	const files = existsSync(join(root, JOURNAL)) ? journalFiles(root) : scannedFiles(root);

	if (files.length === 0) throw new UsageError(`no .sql migration in ${dir}`);

	return files.map((file) => ({ file: join(dir, file), sql: readFileSync(join(root, file), "utf8") }));
}

function journalFiles(root: string): string[] {
	return journalTags(root).map((tag) => {
		const flat = `${tag}.sql`;

		return existsSync(join(root, flat)) ? flat : join(tag, V1_FILE);
	});
}

function journalTags(root: string): string[] {
	const journal = parseJson(readFileSync(join(root, JOURNAL), "utf8"));
	const entries = isObject(journal) && Array.isArray(journal.entries) ? journal.entries : undefined;

	if (!entries) throw new UsageError(`${JOURNAL} has no entries array: not a drizzle-kit journal`);

	return entries
		.filter(isObject)
		.map((entry) => ({ idx: Number(entry.idx), tag: String(entry.tag) }))
		.sort((a, b) => a.idx - b.idx)
		.map(({ tag }) => tag);
}

function parseJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		throw new UsageError(`${JOURNAL} is not valid JSON`);
	}
}

function scannedFiles(root: string): string[] {
	return readdirSync(root, { withFileTypes: true })
		.flatMap((entry) => {
			if (entry.isFile() && entry.name.endsWith(".sql")) return [entry.name];

			const nested = join(entry.name, V1_FILE);

			return entry.isDirectory() && existsSync(join(root, nested)) ? [nested] : [];
		})
		.sort(compareText);
}
