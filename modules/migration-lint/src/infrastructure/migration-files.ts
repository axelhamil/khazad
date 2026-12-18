import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { UsageError } from "@packages/kit/errors";
import { journalTags, migrationFolders } from "@packages/kit/migrations-dir";
import { compareText } from "@packages/kit/values";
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

function tagsOf(root: string): string[] {
	const tags = journalTags(join(root, JOURNAL));

	if (!tags) throw new UsageError(`${JOURNAL} has no entries array: not a drizzle-kit journal`);

	return tags;
}

function journalFiles(root: string): string[] {
	return tagsOf(root).map((tag) => {
		const flat = `${tag}.sql`;

		return existsSync(join(root, flat)) ? flat : join(tag, V1_FILE);
	});
}

function scannedFiles(root: string): string[] {
	const flat = readdirSync(root, { withFileTypes: true })
		.filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
		.map((entry) => entry.name);
	const nested = migrationFolders(root).map((name) => join(name, V1_FILE));

	return [...flat, ...nested].sort(compareText);
}
