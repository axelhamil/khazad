import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { KhazadError } from "@packages/kit/errors";
import {
	findModel,
	type IndexColumn,
	indexAttribute,
	type SchemaFile,
	withIndexLine,
} from "../domain/prisma-schema.ts";
import { type LocatedSchema, locateSchema, resolvePrismaPackage } from "./prisma-runtime.ts";

/** A btree index to render: schema-qualified table (`public.orders`), key columns with their direction. */
export interface PrismaIndexToRender {
	repo: string;
	schema: string[];
	candidate: { table: string; columns: IndexColumn[] };
	name: string;
}

const DIFF_TIMEOUT_MS = 60_000;
const DIFF_CONFIG = 'export default { datasource: { url: "postgresql://khazad@localhost/khazad_migrate_diff" } };\n';

/**
 * Renders a btree index for the Prisma model mapped to `candidate.table` (its `@@map` and `@@schema`):
 * the `@@index([field, field(sort: Desc)], map: "name")` line with the model's field names (not the
 * `@map` columns), and the migration SQL the repo's own `prisma migrate diff` generates between its
 * schema and the schema with that line. `schema[0]` overrides where the schema is found.
 * Contract: throws a UsageError when no model maps to the table or a column has no scalar field, a
 * KhazadError when the prisma CLI is missing or fails.
 */
export async function renderPrismaIndex(input: PrismaIndexToRender): Promise<{ ddl: string; line: string }> {
	const located = locateSchema(input.repo, input.schema[0]);
	const model = findModel(located.parsed, input.candidate.table);
	const line = indexAttribute(model, input.candidate.columns, input.name);
	const after = located.files.map((file) =>
		file.path === model.file ? { ...file, text: withIndexLine(file.text, model, line) } : file,
	);

	return { ddl: await migrateDiff(input.repo, located, after), line };
}

async function migrateDiff(repo: string, located: LocatedSchema, after: SchemaFile[]): Promise<string> {
	const cli = resolvePrismaPackage("prisma", repo);

	if (!cli) throw new KhazadError(`the prisma CLI is not installed in ${repo}: prisma migrate diff renders the SQL.`);

	const temp = mkdtempSync(join(tmpdir(), "khazad-prisma-"));

	try {
		const target = writeSchema(temp, located, after);
		const output = join(temp, "migration.sql");
		const args = diffArgs(cli.version, { from: located.path, to: target, output, temp });

		await runCli(repo, [join(cli.path, "build", "index.js"), ...args]);

		if (!existsSync(output)) throw new KhazadError(`prisma ${cli.version} migrate diff wrote no SQL for the index.`);

		return migrationStatements(readFileSync(output, "utf8"));
	} finally {
		rmSync(temp, { recursive: true, force: true });
	}
}

function writeSchema(temp: string, located: LocatedSchema, files: SchemaFile[]): string {
	const isFolder = statSync(located.path).isDirectory();
	const target = join(temp, "schema");

	for (const file of files) {
		const path = isFolder ? join(target, relative(located.path, file.path)) : join(temp, "schema.prisma");

		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, file.text);
	}

	return isFolder ? target : join(temp, "schema.prisma");
}

function diffArgs(version: string, paths: { from: string; to: string; output: string; temp: string }): string[] {
	const common = ["--script", "--output", paths.output];

	if (Number(version.split(".")[0]) < 7)
		return ["migrate", "diff", "--from-schema-datamodel", paths.from, "--to-schema-datamodel", paths.to, ...common];

	const config = join(paths.temp, "prisma.config.ts");

	writeFileSync(config, DIFF_CONFIG);

	return ["migrate", "diff", "--config", config, "--from-schema", paths.from, "--to-schema", paths.to, ...common];
}

async function runCli(repo: string, args: string[]): Promise<void> {
	const child = Bun.spawn([process.execPath, ...args], {
		cwd: repo,
		stdout: "pipe",
		stderr: "pipe",
		timeout: DIFF_TIMEOUT_MS,
	});
	const [code, stderr, stdout] = await Promise.all([
		child.exited,
		new Response(child.stderr).text(),
		new Response(child.stdout).text(),
	]);

	if (code !== 0)
		throw new KhazadError(`prisma migrate diff failed (exit ${code}): ${(stderr || stdout).trim().slice(0, 400)}`);
}

function migrationStatements(script: string): string {
	return script
		.split("\n")
		.filter((line) => line.trim() !== "" && !line.trim().startsWith("--"))
		.join("\n");
}
