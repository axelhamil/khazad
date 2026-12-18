import { age, bytes, int, pct } from "@packages/kit/format";
import { type JsonObject, num, optNum, str } from "@packages/kit/values";
import type { Ui } from "@packages/tui/ui";
import {
	CACHE_HIT_MIN_RATIO,
	CACHE_HIT_MIN_TABLE_BYTES,
	DEAD_TUPLE_MAX_RATIO,
	HOT_MIN_RATIO,
	HOT_MIN_UPDATES,
	SEQUENCE_MAX_USED_RATIO,
} from "../domain/audit-thresholds.ts";
import type { AuditFindings } from "../infrastructure/audit-findings.ts";
import type { SecurityAudit } from "../infrastructure/security-findings.ts";

interface AuditSection {
	title: string;
	header: string[];
	rows: string[][];
	proposal: string;
}

export function auditText(findings: AuditFindings & { security?: SecurityAudit }, ui: Ui): string {
	const since = optNum(findings.countersSince, "age");
	const origin = findings.countersSince.since_start === true ? "server start (never reset)" : "last stats reset";
	const header = `usage counters cover ${age(since)} (since ${origin}); a replica may use indexes unused here. Proposals only.`;

	const security = findings.security ? [securityText(findings.security, ui)] : [];

	return [ui.tone(header, "muted"), ...sections(findings).map((audit) => renderSection(audit, ui)), ...security].join(
		"\n",
	);
}

function securityText(audit: SecurityAudit, ui: Ui): string {
	const role = audit.appRole ? `app role ${audit.appRole}` : "no app role";
	const rows = audit.findings.map((finding) => [finding.rule, finding.scope, finding.hint]);
	const found = rows.length === 0 ? ui.tone("none", "muted") : ui.table(["rule", "scope", "finding"], rows);
	const skipped = audit.notChecked.map(({ rules, reason }) => `not checked: ${rules.join(", ")}: ${reason}`);

	return ui.section(`Security (${rows.length}, ${role})`, [found, ...skipped].join("\n"));
}

function renderSection(audit: AuditSection, ui: Ui): string {
	if (audit.rows.length === 0) return ui.section(`${audit.title} (0)`, ui.tone("none", "muted"));

	return ui.section(
		`${audit.title} (${audit.rows.length})`,
		`${ui.table(audit.header, audit.rows)}\n${ui.tone(`-> ${audit.proposal}`, "accent")}`,
	);
}

function sections(findings: AuditFindings): AuditSection[] {
	return [
		unusedSection(findings.unused),
		duplicatesSection(findings.duplicates),
		redundantSection(findings.redundant),
		invalidSection(findings.invalid),
		foreignKeysSection(findings.unindexedForeignKeys),
		deadSection(findings.deadOrUnanalyzed),
		cacheSection(findings.lowCacheHit),
		sequencesSection(findings.sequences),
		hotSection(findings.lowHot),
	];
}

function unusedSection(rows: JsonObject[]): AuditSection {
	return {
		title: "Unused indexes (idx_scan = 0, not unique/PK/constraint)",
		header: ["index", "table", "size"],
		rows: rows.map((row) => [str(row, "index_name"), str(row, "table_name"), bytes(num(row, "size"))]),
		proposal: "drop candidates if the counters cover a full business cycle (DROP INDEX CONCURRENTLY in a migration)",
	};
}

function duplicatesSection(rows: JsonObject[]): AuditSection {
	return {
		title: "Duplicate indexes (same columns, opclasses, predicate, expressions)",
		header: ["index", "duplicate of", "table", "size"],
		rows: rows.map((row) => [
			str(row, "index_name"),
			str(row, "duplicate_of"),
			str(row, "table_name"),
			bytes(num(row, "size")),
		]),
		proposal: "drop the first one, keep the unique/PK or older one",
	};
}

function redundantSection(rows: JsonObject[]): AuditSection {
	return {
		title: "Redundant indexes (key columns a strict prefix of another index)",
		header: ["index", "covered by", "table", "size"],
		rows: rows.map((row) => [
			str(row, "index_name"),
			str(row, "covered_by"),
			str(row, "table_name"),
			bytes(num(row, "size")),
		]),
		proposal:
			"drop candidates: the wider index serves the same lookups (check the extra width does not hurt hot queries)",
	};
}

function invalidSection(rows: JsonObject[]): AuditSection {
	return {
		title: "Invalid indexes",
		header: ["index", "table"],
		rows: rows.map((row) => [str(row, "index_name"), str(row, "table_name")]),
		proposal: "a failed CREATE INDEX CONCURRENTLY: drop and recreate it",
	};
}

function foreignKeysSection(rows: JsonObject[]): AuditSection {
	return {
		title: "Foreign keys without a leading index on the referencing columns",
		header: ["constraint", "table", "columns", "references", "proposal"],
		rows: rows.map((row) => [
			str(row, "constraint_name"),
			str(row, "table_name"),
			str(row, "columns"),
			str(row, "referenced"),
			`CREATE INDEX ON ${str(row, "table_name")} (${str(row, "columns")});`,
		]),
		proposal:
			"deletes and updates on the referenced table scan the referencing one (trigger time): add the index if it is deleted from or joined",
	};
}

function deadSection(rows: JsonObject[]): AuditSection {
	return {
		title: `Tables with dead tuples > ${DEAD_TUPLE_MAX_RATIO * 100} % or never analyzed`,
		header: ["table", "live", "dead", "dead %", "never analyzed", "vacuumed"],
		rows: rows.map((row) => [
			str(row, "table_name"),
			int(num(row, "live")),
			int(num(row, "dead")),
			pct(optNum(row, "dead_ratio")),
			row.never_analyzed === true ? "yes" : "no",
			vacuumedText(optNum(row, "vacuum_age")),
		]),
		proposal: "ANALYZE now; tune autovacuum_vacuum_scale_factor / analyze thresholds on these tables",
	};
}

function vacuumedText(seconds: number | undefined): string {
	return seconds === undefined ? "never" : `${age(seconds)} ago`;
}

function cacheSection(rows: JsonObject[]): AuditSection {
	return {
		title: `Cache hit ratio < ${CACHE_HIT_MIN_RATIO * 100} % on tables > ${bytes(CACHE_HIT_MIN_TABLE_BYTES)}`,
		header: ["table", "size", "hit ratio", "reads"],
		rows: rows.map((row) => [
			str(row, "table_name"),
			bytes(num(row, "size")),
			pct(optNum(row, "hit_ratio")),
			int(num(row, "reads")),
		]),
		proposal: "find the scans reading them (statements --order read) before touching shared_buffers",
	};
}

function sequencesSection(rows: JsonObject[]): AuditSection {
	return {
		title: `Sequences above ${SEQUENCE_MAX_USED_RATIO * 100} % of their max`,
		header: ["sequence", "type", "last value", "max", "used"],
		rows: rows.map((row) => [
			str(row, "sequence_name"),
			str(row, "data_type"),
			int(num(row, "last_value")),
			int(num(row, "max_value")),
			pct(optNum(row, "used_ratio")),
		]),
		proposal: "migrate the column and sequence to bigint before exhaustion",
	};
}

function hotSection(rows: JsonObject[]): AuditSection {
	return {
		title: `Low HOT update ratio (< ${HOT_MIN_RATIO * 100} % on > ${HOT_MIN_UPDATES} updates)`,
		header: ["table", "updates", "hot ratio"],
		rows: rows.map((row) => [str(row, "table_name"), int(num(row, "updates")), pct(optNum(row, "hot_ratio"))]),
		proposal:
			"updates touch an indexed column or pages are full: drop indexes on frequently updated columns, lower fillfactor",
	};
}
