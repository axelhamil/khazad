import { resolve } from "node:path";
import { type Command, listOption, stringOption } from "@packages/kit/command";
import { UsageError } from "@packages/kit/errors";
import type { Ui } from "@packages/tui/ui";
import type { RepoPackages } from "../application/ports/repo-packages.port.ts";
import { type SecurityReport, scanSecurity } from "../services/security-scan.ts";

const USAGE = "security --repo <package dir> [--path <file or dir>]... [--tenant-column c]...";

export function createSecurityCommand(packages: RepoPackages): Command<unknown> {
	return {
		name: "security",
		usage: USAGE,
		summary: "Drizzle injection routes and footguns in the code and drizzle-orm CVEs, read from files (no database)",
		options: {
			repo: { type: "string" },
			path: { type: "string", multiple: true },
			"tenant-column": { type: "string", multiple: true },
		},
		help: [
			"  --repo DIR      package that depends on drizzle-orm: its own typescript parses the code, its installed",
			"                  drizzle-orm is checked against the committed CVE table",
			"  --path P        file or directory to scan, repeatable (default: --repo); node_modules, dist, build and",
			"                  dot directories are skipped",
			"  rules           sql_raw_dynamic, sql_identifier_dynamic (sql.raw/sql.identifier of a non constant),",
			"                  execute_dynamic_string (execute of a built string), sql_string_concatenation,",
			"                  drizzle_orm_vulnerable_version, tenant_predicate_missing; footguns: where_may_be_undefined (and()/or() of optional",
			"                  filters, the where vanishes), write_without_where, mass_assignment (request body to",
			"                  values()/set() with no schema parse), like_unescaped_input, limit_from_input; each finding",
			"                  carries file:line (--sarif); a rule that cannot run is listed under Not checked, never a",
			"                  silent pass",
			"  --tenant-column C  tenant column, `col`, `table.col` or `schema.table.col`, repeatable (config tenantColumns):",
			"                  a select, update, delete or db.query read of a pgTable of --repo carrying it, whose where",
			"                  and join conditions name no tenant column, is reported; a predicate it cannot read (a",
			"                  variable, a helper, $dynamic) is skipped; mark an admin query with a comment",
			"                  `// khazad-ignore tenant_predicate_missing` on its line or above its statement",
		].join("\n"),
		run: async (context) => {
			const repoDir = stringOption(context.values, "repo");

			if (!repoDir) throw new UsageError(`usage: khazad ${USAGE}`);

			const repo = resolve(context.cwd, repoDir);
			const paths = listOption(context.values, "path").map((path) => resolve(context.cwd, path));
			const report = await scanSecurity(packages, {
				repo,
				paths: paths.length > 0 ? paths : [repo],
				cwd: context.cwd,
				tenantColumns: listOption(context.values, "tenant-column"),
			});

			return { text: reportText(report, context.ui), json: report, findings: report.findings };
		},
	};
}

function reportText(report: SecurityReport, ui: Ui): string {
	const orm = report.drizzleOrm ? `drizzle-orm ${report.drizzleOrm.version}` : "drizzle-orm not installed";
	const ts = report.typescript ? `typescript ${report.typescript.version}` : "typescript not installed";
	const sections = [
		`${report.repo}: ${orm}, ${ts}, ${report.files} files scanned`,
		ui.section("Findings", findingsText(report, ui)),
	];

	if (report.notChecked.length > 0)
		sections.push(
			ui.section(
				"Not checked",
				report.notChecked.map((entry) => `${entry.rules.join(", ")}: ${entry.reason}`).join("\n"),
			),
		);

	return sections.join("\n");
}

function findingsText(report: SecurityReport, ui: Ui): string {
	if (report.findings.length === 0) return ui.tone("none", "muted");

	const rows = report.findings.map((finding) => [
		finding.location ? `${finding.location.file}:${finding.location.line}` : "-",
		finding.rule,
		finding.node,
	]);
	const hints = [...new Set(report.findings.map((finding) => `${finding.rule}: ${finding.hint}`))];

	return [ui.table(["at", "rule", "code"], rows), "", ...hints].join("\n");
}
