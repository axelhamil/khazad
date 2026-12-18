import { join, resolve } from "node:path";
import { securitySeverityOf } from "@packages/contract/sarif";
import {
	type Command,
	type CommandContext,
	csvOption,
	flagOption,
	listOption,
	stringOption,
} from "@packages/kit/command";
import { errorKind, UsageError } from "@packages/kit/errors";
import type { Session } from "@packages/pg/connection";
import type { Ui } from "@packages/tui/ui";
import { existingDir } from "../infrastructure/source-files.ts";
import { type CatalogTarget, checkSecurity, type SecurityCheckDeps } from "../services/security-check.ts";
import type { SecurityReport } from "../services/security-scan.ts";

const USAGE =
	"security [--repo DIR] [--path P]... [--tenant-column C]... [--migrations DIR] [--app-role NAME] [--sensitive-columns a,b] [--offline]";

export function createSecurityCommand(deps: SecurityCheckDeps): Command<Session> {
	return {
		name: "security",
		usage: USAGE,
		summary:
			"every security rule in one report: Drizzle code, drizzle-kit migrations, catalog (roles, grants, RLS), drizzle-orm CVEs",
		options: {
			repo: { type: "string" },
			path: { type: "string", multiple: true },
			"tenant-column": { type: "string", multiple: true },
			migrations: { type: "string" },
			"app-role": { type: "string" },
			"sensitive-columns": { type: "string", multiple: true },
			offline: { type: "boolean" },
		},
		help: [
			"  --repo DIR      package that depends on drizzle-orm (config drizzle.repo, default .): its own typescript",
			"                  parses the code, its installed drizzle-orm is checked against the committed CVE table",
			"  --path P        file or directory to scan, repeatable (default: --repo); node_modules, dist, build and",
			"                  dot directories are skipped",
			"  --tenant-column C  tenant column, `col`, `table.col` or `schema.table.col`, repeatable (config tenantColumns):",
			"                  a select, update, delete or db.query read of a pgTable of --repo carrying it, whose where",
			"                  and join conditions name no tenant column, is reported; a predicate it cannot read (a",
			"                  variable, a helper, $dynamic) is skipped; mark an admin query with a comment",
			"                  `// khazad-ignore tenant_predicate_missing` on its line or above its statement; the catalog",
			"                  side lists its tables without RLS and RLS with a policy that opens every tenant",
			"  --migrations D  drizzle-kit out folder (config drizzle.migrations, default <repo>/drizzle when it exists):",
			"                  the security rules of `migrations lint`, no lock rule",
			"  --app-role N    role the app connects as (config security.appRole), --sensitive-columns as in audit",
			"  --offline       skip the catalog (no database); otherwise it reads the catalog like `audit --security`",
			"  checked         code: sql_raw_dynamic, sql_identifier_dynamic, execute_dynamic_string,",
			"                  sql_string_concatenation, drizzle_orm_vulnerable_version, tenant_predicate_missing; footguns:",
			"                  where_may_be_undefined (and()/or() of optional filters, the where vanishes),",
			"                  write_without_where, mass_assignment (request body to values()/set() with no schema parse),",
			"                  like_unescaped_input, limit_from_input; migrations: rls_disabled,",
			"                  policy_dropped and the grants, roles, SECURITY DEFINER and extensions they plant; catalog: the",
			"                  rules of `audit --security`; each finding has a CWE and a security-severity (--sarif)",
			"  not checked     anything else: dependencies other than drizzle-orm, app code outside Drizzle calls, the",
			"                  prod server's roles and settings (environment findings are facts of this server); a rule",
			"                  that cannot run is listed under Not checked, never a silent pass",
			"  --fail-on high  exit 1 on a finding of that security severity or above (critical, high, medium, low)",
		].join("\n"),
		run: async (context) => {
			const repo = resolve(context.cwd, stringOption(context.values, "repo") ?? ".");
			const paths = listOption(context.values, "path").map((path) => resolve(context.cwd, path));
			const report = await checkSecurity(deps, {
				repo,
				paths: paths.length > 0 ? paths : [repo],
				cwd: context.cwd,
				tenantColumns: listOption(context.values, "tenant-column"),
				migrationsDir: migrationsDir(context, repo),
				catalog: flagOption(context.values, "offline") ? undefined : catalogTarget(context),
			});

			return { text: reportText(report, context.ui), json: report, findings: report.findings };
		},
	};
}

function migrationsDir(context: CommandContext<Session>, repo: string): string | undefined {
	const given = stringOption(context.values, "migrations");

	if (given) return resolve(context.cwd, given);

	return existingDir(join(repo, "drizzle"));
}

function catalogTarget(context: CommandContext<Session>): CatalogTarget {
	return {
		appRole: stringOption(context.values, "app-role"),
		sensitiveColumns: csvOption(context.values, "sensitive-columns"),
		tenantColumns: listOption(context.values, "tenant-column"),
		connect: () => connectOrOffline(context),
	};
}

async function connectOrOffline(context: CommandContext<Session>): Promise<Session> {
	try {
		return await context.connect();
	} catch (error) {
		if (errorKind(error) !== "usage" || !(error instanceof Error)) throw error;

		throw new UsageError(`${error.message} Or pass --offline to skip the catalog.`);
	}
}

export function reportText(report: SecurityReport, ui: Ui): string {
	const orm = report.drizzleOrm ? `drizzle-orm ${report.drizzleOrm.version}` : "drizzle-orm not installed";
	const ts = report.typescript ? `typescript ${report.typescript.version}` : "typescript not installed";
	const migrations = report.migrations ? `, ${report.migrations.files} migrations in ${report.migrations.dir}` : "";
	const catalog = report.catalog ? `, catalog read${roleOf(report.catalog.appRole)}` : "";
	const sections = [
		ui.box(`${report.repo}: ${orm}, ${ts}, ${report.files} files scanned${migrations}${catalog}`),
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

function roleOf(appRole: string | null): string {
	return appRole ? ` for role ${appRole}` : "";
}

function findingsText(report: SecurityReport, ui: Ui): string {
	if (report.findings.length === 0) return ui.tone("none", "muted");

	const rows = report.findings.map((finding) => [
		securitySeverityOf(finding.rule) ?? "-",
		finding.location ? `${finding.location.file}:${finding.location.line}` : (finding.scope ?? "catalog"),
		finding.rule,
		finding.node,
	]);
	const hints = [...new Set(report.findings.map((finding) => `${finding.rule}: ${finding.hint}`))];

	return [ui.table(["severity", "at", "rule", "object"], rows), "", ...hints].join("\n");
}
