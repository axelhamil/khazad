import { join, relative } from "node:path";
import type { CommandResult } from "@packages/contract/outputs";
import { DRIZZLE_FOOTGUN_RULE_IDS } from "@packages/contract/rule-ids";
import { planlessFinding } from "@packages/kit/planless-finding";
import { type InstalledPackage, installedPackage } from "@packages/kit/repo-modules";
import { CODE_HINTS, CODE_RULES } from "../domain/code-findings.ts";
import { type Advisory, DRIZZLE_ORM_ADVISORIES } from "../domain/drizzle-orm-advisories.ts";
import { TENANT_RULE, type TenantTable, tenantHint } from "../domain/tenant-findings.ts";
import { dependencyLine, readSource, sourceFiles } from "../infrastructure/source-files.ts";
import { matchingAdvisories } from "./advisories.ts";
import { isTypeScriptApi, scanSource } from "./code-scan.ts";
import type { TypeScriptApi } from "./source-scope.ts";
import { scanTenantPredicates, tenantTablesOf } from "./tenant-scan.ts";

export type SecurityReport = CommandResult<"security">;

type Finding = SecurityReport["findings"][number];

export interface SecurityScanInput {
	repo: string;
	paths: string[];
	cwd: string;
	tenantColumns: string[];
}

export async function scanSecurity(input: SecurityScanInput): Promise<SecurityReport> {
	const drizzleOrm = installedPackage("drizzle-orm", input.repo);
	const typescript = installedPackage("typescript", input.repo);
	const ts = typescript ? await loadTypeScript(typescript) : undefined;
	const files = ts ? sourceFiles(input.paths) : [];
	const tenantTables = ts ? repoTenantTables(ts, input) : [];
	const codeFindings = ts ? files.flatMap((file) => codeFindingsOf(ts, file, input.cwd, tenantTables)) : [];

	return {
		repo: input.repo,
		drizzleOrm: drizzleOrm ? { version: drizzleOrm.version, path: drizzleOrm.dir } : null,
		typescript: typescript ? { version: typescript.version, path: typescript.dir } : null,
		files: files.length,
		findings: [...codeFindings, ...versionFindings(drizzleOrm, input)],
		notChecked: [...notChecked(input.repo, ts, drizzleOrm), ...tenantNotChecked(ts, input, tenantTables)],
	};
}

async function loadTypeScript(typescript: InstalledPackage): Promise<TypeScriptApi | undefined> {
	const loaded: unknown = await import(typescript.entry);
	const api = typeof loaded === "object" && loaded !== null ? Reflect.get(loaded, "default") : undefined;

	if (isTypeScriptApi(api)) return api;

	return isTypeScriptApi(loaded) ? loaded : undefined;
}

function repoTenantTables(ts: TypeScriptApi, input: SecurityScanInput): TenantTable[] {
	if (input.tenantColumns.length === 0) return [];

	return sourceFiles([input.repo]).flatMap((file) => tenantTablesOf(ts, file, readSource(file), input.tenantColumns));
}

function codeFindingsOf(ts: TypeScriptApi, file: string, cwd: string, tenantTables: TenantTable[]): Finding[] {
	const location = relative(cwd, file);
	const text = readSource(file);
	const injections = scanSource(ts, file, text).map((hit) =>
		finding(hit.rule, hit.excerpt, CODE_HINTS[hit.rule], { file: location, line: hit.line }),
	);
	const tenants = scanTenantPredicates(ts, file, text, tenantTables).map((hit) =>
		finding(TENANT_RULE, hit.excerpt, tenantHint(hit.table), { file: location, line: hit.line }),
	);

	return [...injections, ...tenants].sort((a, b) => (a.location?.line ?? 0) - (b.location?.line ?? 0));
}

function versionFindings(drizzleOrm: InstalledPackage | undefined, input: SecurityScanInput): Finding[] {
	if (!drizzleOrm) return [];

	const manifest = join(input.repo, "package.json");
	const line = dependencyLine(manifest, "drizzle-orm");
	const location = line === undefined ? undefined : { file: relative(input.cwd, manifest), line };

	return matchingAdvisories(drizzleOrm.version, DRIZZLE_ORM_ADVISORIES).map((advisory) =>
		finding(
			"drizzle_orm_vulnerable_version",
			`drizzle-orm ${drizzleOrm.version}`,
			advisoryHint(drizzleOrm.version, advisory),
			location,
		),
	);
}

function advisoryHint(version: string, advisory: Advisory): string {
	const fixes = advisory.ranges.map((range) => range.fixed).join(" or ");

	return `drizzle-orm ${version} is affected by ${advisory.cve} (${advisory.id}), ${advisory.summary}: upgrade to ${fixes} or later, ${advisory.source}`;
}

function finding(
	rule: Finding["rule"],
	node: string,
	hint: string,
	location: Finding["location"] | undefined,
): Finding {
	return { ...planlessFinding(rule, node, hint), ...(location ? { location } : {}) };
}

function notChecked(
	repo: string,
	ts: TypeScriptApi | undefined,
	drizzleOrm: InstalledPackage | undefined,
): SecurityReport["notChecked"] {
	const entries: SecurityReport["notChecked"] = [];

	if (!ts)
		entries.push({
			rules: [...CODE_RULES, TENANT_RULE, ...DRIZZLE_FOOTGUN_RULE_IDS],
			reason: `no typescript resolves from ${repo}: the code rules parse with the repo's own typescript, install it`,
		});

	if (!drizzleOrm)
		entries.push({
			rules: ["drizzle_orm_vulnerable_version"],
			reason: `no drizzle-orm resolves from ${repo}: run the repo's install, or point --repo at the package using Drizzle`,
		});

	return entries;
}

function tenantNotChecked(
	ts: TypeScriptApi | undefined,
	input: SecurityScanInput,
	tenantTables: TenantTable[],
): SecurityReport["notChecked"] {
	if (!ts) return [];

	if (input.tenantColumns.length === 0)
		return [
			{
				rules: [TENANT_RULE],
				reason: "no tenant column given: pass --tenant-column or set tenantColumns in khazad.config.ts",
			},
		];

	if (tenantTables.length > 0) return [];

	return [
		{
			rules: [TENANT_RULE],
			reason: `no pgTable of ${input.repo} carries ${input.tenantColumns.join(", ")}: check --tenant-column or --repo`,
		},
	];
}
