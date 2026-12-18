import { type Command, defaultedOption, stringOption } from "@packages/kit/command";
import { UsageError } from "@packages/kit/errors";
import { truncate } from "@packages/kit/format";
import type { Ui } from "@packages/tui/ui";
import { PG_VERSIONS } from "../domain/lock-table.ts";
import { lintMigrations, type MigrationsLint } from "../services/migration-lint.ts";

const DEFAULT_DIR = "drizzle";
const SQL_WIDTH = 90;

function parseVersion(value: string): number {
	const version = Number(value);

	if (!Number.isInteger(version) || version < PG_VERSIONS.oldest || version > PG_VERSIONS.newest)
		throw new UsageError(`--pg-version must be a PostgreSQL major from ${PG_VERSIONS.oldest} to ${PG_VERSIONS.newest}`);

	return version;
}

export const migrationsCommand: Command<unknown> = {
	name: "migrations",
	usage: `migrations lint [dir] [--pg-version ${PG_VERSIONS.oldest}..${PG_VERSIONS.newest}]`,
	summary:
		"lint drizzle-kit SQL migrations for locks that block reads or writes while a table is read or rewritten, and for security regressions",
	options: { "pg-version": { type: "string", default: "18" }, migrations: { type: "string" } },
	help: [
		"  dir              drizzle-kit out directory, read in meta/_journal.json order, else <name>.sql and",
		"                   <name>/migration.sql by name (default: --migrations, drizzle.migrations of the config, ./drizzle)",
		"  --pg-version N   PostgreSQL major the migrations run on (default 18): picks the lock table entries",
		"  lock table       lock, rewrite and full read of each change, traced on PostgreSQL 13 to 19 (pg_locks, relfilenode)",
		"  flagged          a change that reads or rewrites an existing table under a lock that blocks writes; a table",
		"                   created earlier in the same file is empty and never flagged; column types and validated",
		"                   CHECK (col IS NOT NULL) constraints carry over from the earlier migrations",
		"  security         RLS disabled or no longer forced, a policy dropped and not created again in the same file,",
		"                   grants to PUBLIC (tables, sequences, CREATE on a schema, default privileges), SECURITY DEFINER",
		"                   without SET search_path, CREATE EXTENSION dblink, postgres_fdw or file_fdw, a role given",
		"                   SUPERUSER or BYPASSRLS; flagged on any table, new or not",
		"  fix              each finding lists safer SQL; drizzle-kit migrate runs pending migrations in one transaction,",
		"                   so a CONCURRENTLY step runs as its own step outside it",
		"  no database: nothing is measured or opened",
	].join("\n"),
	run: async ({ values, positionals, cwd, ui }) => {
		const [subcommand, dirArgument, ...extra] = positionals;

		if (subcommand !== "lint" || extra.length > 0) throw new UsageError(`usage: khazad ${migrationsCommand.usage}`);

		const dir = dirArgument ?? stringOption(values, "migrations") ?? DEFAULT_DIR;
		const lint = lintMigrations({ dir, cwd, pgVersion: parseVersion(defaultedOption(values, "pg-version")) });

		return { text: render(lint, ui), json: lint, findings: lint.findings };
	},
};

function render(lint: MigrationsLint, ui: Ui): string {
	const header = `migrations in ${lint.dir}, PostgreSQL ${lint.pgVersion}: ${lint.findings.length} finding(s)`;
	const files = lint.migrations.map(({ file, changes }) =>
		ui.section(
			file,
			ui.table(
				["line", "lock", "rewrite", "scan", "change"],
				changes.map((change) => [
					String(change.line),
					change.lock ?? "-",
					flag(change.rewrite),
					flag(change.scan),
					truncate(change.newTable ? `(new table) ${change.sql}` : change.sql, SQL_WIDTH),
				]),
			),
		),
	);

	return [header, ...files, ...findingsText(lint, ui)].join("\n");
}

function flag(value: boolean | null): string {
	if (value === null) return "-";

	return value ? "yes" : "no";
}

function findingsText(lint: MigrationsLint, ui: Ui): string[] {
	if (lint.findings.length === 0) return [];

	const lines = lint.findings.flatMap((finding, index) => {
		const where = finding.location ? `${finding.location.file}:${finding.location.line}` : "";
		const fix = fixOf(lint, finding, occurrence(lint.findings, index));

		return [`${finding.rule}  ${where}`, `  ${finding.hint}`, ...fix.map((line) => `    ${line}`)];
	});

	return [ui.section("findings", lines.join("\n"))];
}

type LintFinding = MigrationsLint["findings"][number];

function occurrence(findings: readonly LintFinding[], index: number): number {
	const finding = findings[index];

	return findings.slice(0, index).filter((earlier) => sameChange(earlier, finding)).length;
}

function sameChange(left: LintFinding, right: LintFinding | undefined): boolean {
	return (
		left.node === right?.node &&
		left.location?.file === right.location?.file &&
		left.location?.line === right.location?.line
	);
}

function fixOf(lint: MigrationsLint, finding: LintFinding, nth: number): string[] {
	const { location, node } = finding;
	const migration = lint.migrations.find(({ file }) => file === location?.file);
	const changes = migration?.changes.filter(
		(candidate) => candidate.line === location?.line && candidate.kind === node,
	);

	return changes?.[nth]?.fix ?? [];
}
