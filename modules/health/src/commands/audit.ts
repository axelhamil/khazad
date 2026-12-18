import { outputSchemas } from "@packages/contract/outputs";
import type { Command } from "@packages/kit/command";
import type { Session } from "@packages/pg/connection";
import { readAuditFindings } from "../infrastructure/audit-findings.ts";
import { auditText } from "./audit-report.ts";

export const auditCommand: Command<Session> = {
	name: "audit",
	usage: "audit",
	summary: "index and table health: unused, duplicate, redundant, invalid, unindexed FKs, bloat, cache, sequences, HOT",
	options: {},
	help: "  proposals only: nothing is dropped or created; counters are relative to the stats reset shown",
	run: async (context) => {
		const findings = await (await context.connect()).transaction("read", readAuditFindings);

		return { text: auditText(findings), json: outputSchemas.audit.parse(findings) };
	},
};
