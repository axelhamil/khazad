import { describe, expect, test } from "bun:test";
import { type AuditRows, auditFindings } from "../domain/audit-rules.ts";

const EMPTY: AuditRows = {
	countersSince: { age: 90_000, since_start: false },
	unused: [],
	duplicates: [],
	redundant: [],
	invalid: [],
	unindexedForeignKeys: [],
	deadOrUnanalyzed: [],
};

function findingsOf(rows: Partial<AuditRows>) {
	return auditFindings({ ...EMPTY, ...rows });
}

describe("audit findings", () => {
	test("an unused index says how long the counters have been counting and since when", () => {
		const [finding] = findingsOf({
			unused: [{ index_name: "events_kind_idx", table_name: "events", size: 4096, definition: "x" }],
		});

		expect(finding?.rule).toBe("unused_index");
		expect(finding?.node).toBe("events_kind_idx");
		expect(finding?.numbers).toEqual({ size: 4096, counters_age_seconds: 90_000 });
		expect(finding?.hint).toContain("1d");
		expect(finding?.hint).toContain("last stats reset");
		expect(finding?.action).toEqual({ kind: "drop_index", index: "events_kind_idx", table: "events" });
	});

	test("duplicate, redundant and invalid indexes name the index to drop and the one that replaces it", () => {
		const base = { table_name: "orders", size: 1, definition: "x" };
		const found = findingsOf({
			duplicates: [{ ...base, index_name: "a", duplicate_of: "b" }],
			redundant: [{ ...base, index_name: "c", covered_by: "d", schema_name: "public" }],
			invalid: [{ index_name: "e", table_name: "orders", definition: "x" }],
		});

		expect(found.map((finding) => [finding.rule, finding.node])).toEqual([
			["duplicate_index", "a"],
			["redundant_index", "c"],
			["invalid_index", "e"],
		]);
		expect(found[0]?.hint).toContain("b");
		expect(found[1]?.hint).toContain("d");
	});

	test("a foreign key without index asks for an index on its unquoted columns of its unquoted table", () => {
		const [finding] = findingsOf({
			unindexedForeignKeys: [
				{
					constraint_name: "child_parent_fk",
					table_name: 'audit_case."Child"',
					columns: '"parentId", tenant_id',
					referenced: 'audit_case."Parent"',
				},
			],
		});

		expect(finding?.rule).toBe("fk_without_index");
		expect(finding?.node).toBe("child_parent_fk");
		expect(finding?.action).toEqual({
			kind: "add_index",
			schema: "audit_case",
			table: "Child",
			columns: ["parentId", "tenant_id"],
		});
	});

	test("a table is bloated only with at least 1000 dead tuples over 20 % of its rows, never for a missing ANALYZE alone", () => {
		const row = { table_name: "public.sessions", live: 4000, dead: 6000, dead_ratio: 0.6, never_analyzed: false };
		const found = findingsOf({
			deadOrUnanalyzed: [
				{ ...row, vacuum_age: null },
				{ ...row, table_name: "public.tiny", live: 5, dead: 5, dead_ratio: 0.5 },
				{ ...row, table_name: "public.fresh", live: 10, dead: 0, dead_ratio: 0, never_analyzed: true },
			],
		});

		expect(found.map((finding) => [finding.rule, finding.node])).toEqual([["bloat", "public.sessions"]]);
		expect(found[0]?.numbers).toEqual({ live: 4000, dead: 6000, dead_ratio: 0.6 });
	});
});
