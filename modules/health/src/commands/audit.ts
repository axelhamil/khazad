import { resolve } from "node:path";
import { outputSchemas } from "@packages/contract/outputs";
import { type Command, listOption, type OptionValues, stringOption } from "@packages/kit/command";
import { UsageError } from "@packages/kit/errors";
import type { Session } from "@packages/pg/connection";
import type { DdlRenderer } from "../application/ports/ddl-renderer.port.ts";
import { auditFindings } from "../domain/audit-rules.ts";
import { readAuditFindings } from "../infrastructure/audit-findings.ts";
import { type DrizzleTarget, type FixedFinding, withFixes } from "../services/audit-fixes.ts";
import { auditText } from "./audit-report.ts";

export function createAuditCommand(renderer: DdlRenderer): Command<Session> {
	return {
		name: "audit",
		usage: "audit [--repo DIR [--schema m.ts]...]",
		summary:
			"index and table health: unused, duplicate, redundant, invalid, unindexed FKs, bloat, cache, sequences, HOT",
		options: { repo: { type: "string" }, schema: { type: "string", multiple: true } },
		help: [
			"  proposals only: nothing is dropped or created; counters are relative to the stats reset shown",
			"  findings        unused_index, duplicate_index, redundant_index, invalid_index, fk_without_index, bloat (rule ids,",
			"                  --fail-on and --json `findings`); an index that is unique, a primary key or backs a constraint is",
			"                  never reported to drop",
			"  --repo DIR      Drizzle fix of each finding: an index to drop gets a removal instruction, a foreign key the",
			"                  `index(...).on(...)` line rendered by the repo's drizzle-kit; --schema gives the modules defining the",
			"                  tables (default: the schema file of the closest drizzle config)",
		].join("\n"),
		run: async (context) => {
			const target = drizzleTarget(context.values);
			const rows = await (await context.connect()).transaction("read", readAuditFindings);
			const findings = await withFixes(auditFindings(rows), renderer, target);

			return {
				text: auditText(rows),
				json: outputSchemas.audit.parse({ ...rows, findings: findings.map(toJson) }),
				findings: findings.map(({ rule, hint }) => ({ rule, hint })),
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

function toJson({ rule, node, hint, numbers, fix }: FixedFinding) {
	return { rule, node, path: "", costMs: 0, buffers: 0, numbers, hint, ...(fix ? { fix } : {}) };
}
