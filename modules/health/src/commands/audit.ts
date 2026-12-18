import { resolve } from "node:path";
import { outputSchemas } from "@packages/contract/outputs";
import {
	type Command,
	type CommandContext,
	csvOption,
	flagOption,
	listOption,
	type OptionValues,
	stringOption,
} from "@packages/kit/command";
import { UsageError } from "@packages/kit/errors";
import { withFingerprints } from "@packages/kit/fingerprint";
import { planlessFinding } from "@packages/kit/planless-finding";
import type { Session } from "@packages/pg/connection";
import type { DdlRenderer } from "../application/ports/ddl-renderer.port.ts";
import { auditFindings } from "../domain/audit-rules.ts";
import { DEFAULT_SENSITIVE_COLUMNS } from "../domain/security-rules.ts";
import { readAuditFindings } from "../infrastructure/audit-findings.ts";
import { readSecurityAudit, type SecurityInput } from "../infrastructure/security-findings.ts";
import { type DrizzleTarget, type FixedFinding, withFixes } from "../services/audit-fixes.ts";
import { auditText } from "./audit-report.ts";

const NO_FILE = { root: ".", cwd: "." };

export function createAuditCommand(renderer: DdlRenderer): Command<Session> {
	return {
		name: "audit",
		usage:
			"audit [--repo DIR [--schema m.ts]...] [--security [--app-role NAME] [--sensitive-columns a,b] [--tenant-column c]...]",
		summary:
			"index and table health: unused, duplicate, redundant, invalid, unindexed FKs, bloat, cache, sequences, HOT",
		options: {
			repo: { type: "string" },
			schema: { type: "string", multiple: true },
			security: { type: "boolean" },
			"app-role": { type: "string" },
			"sensitive-columns": { type: "string", multiple: true },
			"tenant-column": { type: "string", multiple: true },
		},
		help: [
			"  proposals only: nothing is dropped or created; counters are relative to the stats reset shown",
			"  findings        unused_index, duplicate_index, redundant_index, invalid_index, fk_without_index, bloat (rule ids,",
			"                  --fail-on and --json `findings`); an index that is unique, a primary key or backs a constraint is",
			"                  never reported to drop",
			"  --repo DIR      Drizzle fix of each finding: an index to drop gets a removal instruction, a foreign key the",
			"                  `index(...).on(...)` line rendered by the repo's drizzle-kit; --schema gives the modules defining the",
			"                  tables (default: the schema file of the closest drizzle config)",
			"  --security               adds the security posture read from the catalog: app role attributes and",
			"                           table ownership, PUBLIC grants, SECURITY DEFINER functions, extensions that",
			"                           reach outside, secrets in plain text; each says schema or environment fact",
			"  --app-role NAME          role the app connects as (config security.appRole); without it the role",
			"                           rules are listed as not checked",
			`  --sensitive-columns a,b  column name fragments (config security.sensitiveColumns, default`,
			`                           ${DEFAULT_SENSITIVE_COLUMNS.join(",")}), reported as hints`,
			"  --tenant-column C        tenant column, `col`, `table.col` or `schema.table.col`, repeatable (config",
			"                           tenantColumns): its tables without RLS, and RLS with a permissive policy that",
			"                           opens every tenant, are reported; without it those rules are listed as not",
			"                           checked. RLS on without any policy is reported on every table",
		].join("\n"),
		run: async (context) => {
			const target = drizzleTarget(context.values);
			const security = flagOption(context.values, "security") ? securityInput(context) : undefined;
			const session = await context.connect();
			const rows = await session.transaction("read", async (tx) => ({
				...(await readAuditFindings(tx)),
				...(security ? { security: await readSecurityAudit(tx, security) } : {}),
			}));
			const findings = await withFixes(auditFindings(rows), renderer, target);
			const placed = withFingerprints(findings.map(toJson), NO_FILE);
			const posture = rows.security && {
				security: { ...rows.security, findings: withFingerprints(rows.security.findings, NO_FILE) },
			};
			const json = outputSchemas.audit.parse({ ...rows, ...posture, findings: placed });

			return {
				text: auditText(rows, context.ui),
				json,
				findings: [...placed, ...(json.security?.findings ?? [])],
			};
		},
	};
}

function drizzleTarget(values: OptionValues): DrizzleTarget | undefined {
	const repo = stringOption(values, "repo");
	const schema = listOption(values, "schema");

	if (!repo && schema.length > 0) throw new UsageError("--schema needs --repo <package dir>.");

	return repo ? { repo: resolve(repo), schema: schema.map((path) => resolve(path)) } : undefined;
}

function securityInput(context: CommandContext<Session>): SecurityInput {
	return {
		appRole: stringOption(context.values, "app-role"),
		sensitiveColumns: csvOption(context.values, "sensitive-columns"),
		tenantColumns: listOption(context.values, "tenant-column"),
	};
}

function toJson({ rule, node, hint, numbers, fix }: FixedFinding) {
	return { ...planlessFinding(rule, node, hint, numbers), ...(fix ? { fix } : {}) };
}
