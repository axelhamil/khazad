import type { RuleId } from "@packages/contract/rule-ids";
import { age, pct } from "@packages/kit/format";
import { type JsonObject, num, optNum, str } from "@packages/kit/values";
import { BLOAT_MIN_DEAD_TUPLES, DEAD_TUPLE_MAX_RATIO } from "./audit-thresholds.ts";

type AuditRuleId = Extract<
	RuleId,
	"unused_index" | "duplicate_index" | "redundant_index" | "invalid_index" | "fk_without_index" | "bloat"
>;

export type AuditAction =
	| { kind: "drop_index"; index: string; table: string }
	| { kind: "add_index"; schema: string; table: string; columns: string[] };

export interface AuditFinding {
	rule: AuditRuleId;
	node: string;
	hint: string;
	numbers: Record<string, number>;
	action?: AuditAction;
}

export interface AuditRows {
	countersSince: JsonObject;
	unused: JsonObject[];
	duplicates: JsonObject[];
	redundant: JsonObject[];
	invalid: JsonObject[];
	unindexedForeignKeys: JsonObject[];
	deadOrUnanalyzed: JsonObject[];
}

export function auditFindings(rows: AuditRows): AuditFinding[] {
	return [
		...rows.unused.map((row) => unusedIndex(row, rows.countersSince)),
		...rows.duplicates.map(duplicateIndex),
		...rows.redundant.map(redundantIndex),
		...rows.invalid.map(invalidIndex),
		...rows.unindexedForeignKeys.map(foreignKeyWithoutIndex),
		...rows.deadOrUnanalyzed.flatMap(bloat),
	];
}

function unusedIndex(row: JsonObject, counters: JsonObject): AuditFinding {
	const since = optNum(counters, "age");
	const origin = counters.since_start === true ? "server start (never reset)" : "last stats reset";
	const index = str(row, "index_name");

	return {
		rule: "unused_index",
		node: index,
		hint: `${index} was never scanned in ${age(since)} (since ${origin}): drop candidate if the counters cover a full business cycle; a replica may use it`,
		numbers: { size: num(row, "size"), counters_age_seconds: since ?? 0 },
		action: dropAction(row),
	};
}

function duplicateIndex(row: JsonObject): AuditFinding {
	const index = str(row, "index_name");

	return {
		rule: "duplicate_index",
		node: index,
		hint: `${index} duplicates ${str(row, "duplicate_of")} (same columns, operator classes and predicate): drop it, keep the other`,
		numbers: { size: num(row, "size") },
		action: dropAction(row),
	};
}

function redundantIndex(row: JsonObject): AuditFinding {
	const index = str(row, "index_name");

	return {
		rule: "redundant_index",
		node: index,
		hint: `${index} is a leading prefix of ${str(row, "covered_by")}, which serves the same lookups: drop candidate, check the extra width does not hurt hot queries`,
		numbers: { size: num(row, "size") },
		action: dropAction(row),
	};
}

function invalidIndex(row: JsonObject): AuditFinding {
	const index = str(row, "index_name");

	return {
		rule: "invalid_index",
		node: index,
		hint: `${index} is invalid (a failed CREATE INDEX CONCURRENTLY): remove it, then add it again to rebuild it`,
		numbers: {},
		action: dropAction(row),
	};
}

function dropAction(row: JsonObject): AuditAction {
	return { kind: "drop_index", index: str(row, "index_name"), table: str(row, "table_name") };
}

function foreignKeyWithoutIndex(row: JsonObject): AuditFinding {
	const constraint = str(row, "constraint_name");
	const [schema = "public", table = ""] = splitQualified(str(row, "table_name"));

	return {
		rule: "fk_without_index",
		node: constraint,
		hint: `${constraint} (${str(row, "columns")}) on ${str(row, "table_name")} references ${str(row, "referenced")} with no index starting with those columns: deletes and updates there scan this table; add the index if it is deleted from or joined`,
		numbers: {},
		action: { kind: "add_index", schema, table, columns: str(row, "columns").split(", ").map(unquote) },
	};
}

function bloat(row: JsonObject): AuditFinding[] {
	const dead = num(row, "dead");
	const ratio = optNum(row, "dead_ratio");

	if (ratio === undefined || dead < BLOAT_MIN_DEAD_TUPLES || ratio <= DEAD_TUPLE_MAX_RATIO) return [];

	const table = str(row, "table_name");

	return [
		{
			rule: "bloat",
			node: table,
			hint: `${table} has ${pct(ratio)} dead tuples (${dead} dead, ${num(row, "live")} live): autovacuum is behind, find the long transaction or tune its autovacuum settings`,
			numbers: { live: num(row, "live"), dead, dead_ratio: ratio },
		},
	];
}

function splitQualified(name: string): string[] {
	return (name.match(/"(?:[^"]|"")+"|[^."]+/g) ?? []).map(unquote);
}

function unquote(identifier: string): string {
	if (!identifier.startsWith('"') || !identifier.endsWith('"')) return identifier;

	return identifier.slice(1, -1).replaceAll('""', '"');
}
