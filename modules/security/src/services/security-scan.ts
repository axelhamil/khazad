import { join, relative } from "node:path";
import type { CommandResult } from "@packages/contract/outputs";
import type { RepoPackage, RepoPackages } from "../application/ports/repo-packages.port.ts";
import { CODE_RULES, codeHint } from "../domain/code-findings.ts";
import { type Advisory, DRIZZLE_ORM_ADVISORIES } from "../domain/drizzle-orm-advisories.ts";
import { dependencyLine, readSource, sourceFiles } from "../infrastructure/source-files.ts";
import { matchingAdvisories } from "./advisories.ts";
import { isTypeScriptApi, scanSource, type TypeScriptApi } from "./code-scan.ts";

export type SecurityReport = CommandResult<"security">;

type Finding = SecurityReport["findings"][number];

export interface SecurityScanInput {
	repo: string;
	paths: string[];
	cwd: string;
}

export async function scanSecurity(packages: RepoPackages, input: SecurityScanInput): Promise<SecurityReport> {
	const drizzleOrm = packages.resolve("drizzle-orm", input.repo);
	const typescript = packages.resolve("typescript", input.repo);
	const ts = typescript ? await loadTypeScript(typescript) : undefined;
	const files = ts ? sourceFiles(input.paths) : [];
	const codeFindings = ts ? files.flatMap((file) => codeFindingsOf(ts, file, input.cwd)) : [];

	return {
		repo: input.repo,
		drizzleOrm: drizzleOrm ? { version: drizzleOrm.version, path: drizzleOrm.dir } : null,
		typescript: typescript ? { version: typescript.version, path: typescript.dir } : null,
		files: files.length,
		findings: [...codeFindings, ...versionFindings(drizzleOrm, input)],
		notChecked: notChecked(input.repo, ts, drizzleOrm),
	};
}

async function loadTypeScript(typescript: RepoPackage): Promise<TypeScriptApi | undefined> {
	const loaded: unknown = await import(typescript.entry);
	const api = typeof loaded === "object" && loaded !== null ? Reflect.get(loaded, "default") : undefined;

	if (isTypeScriptApi(api)) return api;

	return isTypeScriptApi(loaded) ? loaded : undefined;
}

function codeFindingsOf(ts: TypeScriptApi, file: string, cwd: string): Finding[] {
	const location = relative(cwd, file);

	return scanSource(ts, file, readSource(file)).map((hit) =>
		finding(hit.rule, hit.excerpt, codeHint(hit.rule), { file: location, line: hit.line }),
	);
}

function versionFindings(drizzleOrm: RepoPackage | undefined, input: SecurityScanInput): Finding[] {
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
	return { rule, node, path: "", costMs: 0, buffers: 0, numbers: {}, hint, ...(location ? { location } : {}) };
}

function notChecked(
	repo: string,
	ts: TypeScriptApi | undefined,
	drizzleOrm: RepoPackage | undefined,
): SecurityReport["notChecked"] {
	const entries: SecurityReport["notChecked"] = [];

	if (!ts)
		entries.push({
			rules: [...CODE_RULES],
			reason: `no typescript resolves from ${repo}: the code rules parse with the repo's own typescript, install it`,
		});

	if (!drizzleOrm)
		entries.push({
			rules: ["drizzle_orm_vulnerable_version"],
			reason: `no drizzle-orm resolves from ${repo}: run the repo's install, or point --repo at the package using Drizzle`,
		});

	return entries;
}
