import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { isObject } from "@packages/kit/values";
import { commitSql } from "@packages/test/helpers";
import { recreateOwnDatabase } from "./eval-database.ts";

/**
 * The real open-source Drizzle app of `pnpm eval:real`: nextjs/saas-starter (MIT), pinned by commit and never
 * floated. Its code is cloned at run time, never committed here.
 */
export const REAL_APP = {
	name: "saas-starter",
	repository: "https://github.com/nextjs/saas-starter",
	commit: "6e33e58b1e553a41fe22e6b941a7229a002de361",
	license: "MIT",
} as const;

const FIXTURES = join(import.meta.dir, "..", "fixtures", "real-app");
const SNIPPETS = join(FIXTURES, "snippets");
const SEED = join(FIXTURES, "seed.sql");
const DATABASE = "khazad_real_app";
const MARK = "created by khazad eval:real";

/** Where the app is cloned by default: a directory per pinned commit under the system temporary directory. */
export function defaultAppDir(): string {
	return join(tmpdir(), "khazad-real-app", `${REAL_APP.name}-${REAL_APP.commit.slice(0, 12)}`);
}

/**
 * Clones `REAL_APP` at its pinned commit into `dir` and installs its dependencies from its own lockfile, scripts
 * off. A `dir` already at that commit with its `node_modules` is reused. Contract: throws when a step fails or the
 * checkout is not the pinned commit.
 */
export function prepareApp(dir: string): void {
	if (isPrepared(dir)) return;

	run(["git", "init", "--quiet", dir], ".");
	run(["git", "fetch", "--quiet", "--depth", "1", REAL_APP.repository, REAL_APP.commit], dir);
	run(["git", "checkout", "--quiet", "--detach", "FETCH_HEAD"], dir);

	if (headOf(dir) !== REAL_APP.commit) throw new Error(`${dir} is not at ${REAL_APP.commit}`);

	run(["pnpm", "install", "--frozen-lockfile", "--ignore-scripts", "--reporter=silent"], dir);
}

/**
 * Recreates database `khazad_real_app` on the server of `serverUrl`, applies the app's drizzle-kit migrations in
 * journal order, commits the seed (`fixtures/real-app/seed.sql`, one connection for `setseed`) and runs ANALYZE
 * from a new connection. Returns its URL.
 */
export async function loadRealAppDatabase(serverUrl: string, appDir: string): Promise<string> {
	const url = await recreateOwnDatabase(serverUrl, DATABASE, MARK);

	for (const migration of await migrationFiles(appDir)) await commitSql(url, await Bun.file(migration).text());

	await commitSql(url, await Bun.file(SEED).text());
	await commitSql(url, "ANALYZE");

	return url;
}

/** One khazad run on the app: its id (a label run), its arguments, and whether it takes the database `--url`. */
export interface RealAppRun {
	id: string;
	args: string[];
	database: boolean;
}

/**
 * The runs of the deterministic eval, all from the app directory: the schema audit with its Drizzle fixes, every
 * security rule (code, migrations, catalog) with the app's tenant column, the migration lint, and one `investigate` per read query of the app.
 */
export async function realAppRuns(appDir: string): Promise<RealAppRun[]> {
	const schema = join(appDir, "lib", "db", "schema.ts");
	const migrations = join(appDir, "lib", "db", "migrations");
	const snippets = await snippetFiles();

	return [
		{ id: "audit", args: ["audit", "--repo", appDir, "--schema", schema], database: true },
		{
			id: "security",
			args: ["security", "--repo", appDir, "--tenant-column", "team_id", "--migrations", migrations],
			database: true,
		},
		{ id: "migrations", args: ["migrations", "lint", migrations], database: false },
		...snippets.map((file) => ({
			id: basename(file, ".ts"),
			args: ["investigate", "--drizzle", file, "--repo", appDir, "--schema", schema],
			database: true,
		})),
	];
}

/** The read query snippets of the app, one per query, sorted: a run id is the file name without `.ts`. */
export async function snippetFiles(): Promise<string[]> {
	return (await readdir(SNIPPETS))
		.filter((file) => file.endsWith(".ts"))
		.sort()
		.map((file) => join(SNIPPETS, file));
}

async function migrationFiles(appDir: string): Promise<string[]> {
	const folder = join(appDir, "lib", "db", "migrations");
	const journal: unknown = await Bun.file(join(folder, "meta", "_journal.json")).json();
	const tags = journalTags(journal);

	return tags.map((tag) => join(folder, `${tag}.sql`));
}

function journalTags(journal: unknown): string[] {
	if (!isObject(journal) || !Array.isArray(journal.entries))
		throw new Error("the app's migrations journal has no entries");

	return journal.entries.flatMap((entry: unknown) =>
		isObject(entry) && typeof entry.tag === "string" ? [entry.tag] : [],
	);
}

function isPrepared(dir: string): boolean {
	return existsSync(join(dir, "node_modules")) && headOf(dir) === REAL_APP.commit;
}

function headOf(dir: string): string | undefined {
	if (!existsSync(join(dir, ".git"))) return undefined;

	const head = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: dir });

	return head.exitCode === 0 ? head.stdout.toString().trim() : undefined;
}

function run(command: string[], cwd: string): void {
	const result = Bun.spawnSync(command, { cwd, stdout: "ignore", stderr: "pipe" });

	if (result.exitCode !== 0) throw new Error(`${command.join(" ")} failed: ${result.stderr.toString().trim()}`);
}
