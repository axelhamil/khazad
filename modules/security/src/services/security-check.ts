import { relative } from "node:path";
import {
	CATALOG_SECURITY_RULE_IDS,
	isSecurityRule,
	MIGRATION_SECURITY_RULE_IDS,
	type RuleId,
} from "@packages/contract/rule-ids";
import { SECURITY_RULE_META } from "@packages/contract/sarif";
import { withFingerprints } from "@packages/kit/fingerprint";
import { compareText } from "@packages/kit/values";
import type { Session } from "@packages/pg/connection";
import { findGitRoot } from "@packages/pg/url";
import type { CatalogSecurity, CatalogSecurityInput } from "../application/ports/catalog-security.port.ts";
import type { MigrationSecurity } from "../application/ports/migration-security.port.ts";
import { type SecurityReport, type SecurityScanInput, scanSecurity } from "./security-scan.ts";

type Finding = SecurityReport["findings"][number];
type NotChecked = SecurityReport["notChecked"][number];

export interface SecurityCheckDeps {
	migrations: MigrationSecurity;
	catalog: CatalogSecurity;
}

export interface CatalogTarget extends CatalogSecurityInput {
	connect(): Promise<Session>;
}

export interface SecurityCheckInput extends SecurityScanInput {
	migrationsDir: string | undefined;
	catalog: CatalogTarget | undefined;
}

interface Part {
	findings: Finding[];
	notChecked: NotChecked[];
	summary: Pick<SecurityReport, "migrations" | "catalog">;
}

const OFFLINE: Part = {
	findings: [],
	notChecked: [
		{
			rules: [...CATALOG_SECURITY_RULE_IDS],
			reason: "--offline: the catalog was not read; drop --offline to check roles, grants, functions and extensions",
		},
	],
	summary: {},
};

export async function checkSecurity(deps: SecurityCheckDeps, input: SecurityCheckInput): Promise<SecurityReport> {
	const code = await scanSecurity(input);
	const migrations = migrationsPart(deps.migrations, input);
	const catalog = input.catalog ? await catalogPart(deps.catalog, input.catalog) : OFFLINE;
	const findings = bySeverity([...code.findings, ...migrations.findings, ...catalog.findings]);

	return {
		...code,
		...migrations.summary,
		...catalog.summary,
		findings: withFingerprints(findings, { root: findGitRoot(input.cwd) ?? input.cwd, cwd: input.cwd }),
		notChecked: [...code.notChecked, ...migrations.notChecked, ...catalog.notChecked],
	};
}

function migrationsPart(lint: MigrationSecurity, input: SecurityCheckInput): Part {
	if (!input.migrationsDir) return noMigrations(input.repo);

	const dir = relative(input.cwd, input.migrationsDir) || ".";
	const result = lint.lint(dir, input.cwd);

	return { findings: result.findings, notChecked: [], summary: { migrations: { dir, files: result.files } } };
}

function noMigrations(repo: string): Part {
	const reason = `no migrations folder: pass --migrations, set drizzle.migrations, or keep them in ${repo}/drizzle`;

	return { findings: [], notChecked: [{ rules: [...MIGRATION_SECURITY_RULE_IDS], reason }], summary: {} };
}

async function catalogPart(catalog: CatalogSecurity, target: CatalogTarget): Promise<Part> {
	const { connect, ...input } = target;
	const audit = await catalog.read(await connect(), input);

	return { findings: audit.findings, notChecked: audit.notChecked, summary: { catalog: { appRole: audit.appRole } } };
}

function score(rule: RuleId): number {
	return isSecurityRule(rule) ? SECURITY_RULE_META[rule].severity : 0;
}

function bySeverity(findings: Finding[]): Finding[] {
	return [...findings].sort(
		(a, b) =>
			score(b.rule) - score(a.rule) ||
			compareText(a.location?.file ?? "", b.location?.file ?? "") ||
			(a.location?.line ?? 0) - (b.location?.line ?? 0) ||
			compareText(a.node, b.node),
	);
}
