import { describe, expect, test } from "bun:test";
import { buildSeedScript, type SnapshotTable } from "../services/seed-script.ts";

function table(name: string, overrides: Partial<SnapshotTable> = {}): SnapshotTable {
	return {
		schema: "public",
		name,
		rows: 1000,
		columns: [{ name: "id", type: "integer", notNull: false, nullFrac: 0, nDistinct: -1, correlation: 1, mcv: null }],
		foreignKeys: [],
		...overrides,
	};
}

const CHILD = table("child", {
	columns: [
		{ name: "id", type: "integer", notNull: false, nullFrac: 0, nDistinct: -1, correlation: 1, mcv: null },
		{ name: "parent_id", type: "integer", notNull: false, nullFrac: 0, nDistinct: 50, correlation: 0, mcv: null },
	],
	foreignKeys: [{ columns: ["parent_id"], refSchema: "public", refTable: "parent", refColumns: ["id"] }],
});

describe("buildSeedScript", () => {
	test("the same input gives the same script, another seed another one", () => {
		const input = { tables: [table("parent"), CHILD], seed: "a", scale: 1 };

		expect(buildSeedScript(input).script).toBe(buildSeedScript(input).script);
		expect(buildSeedScript({ ...input, seed: "b" }).script).not.toBe(buildSeedScript(input).script);
	});

	test("parents come before the children that reference them, whatever the snapshot order", () => {
		const { tables } = buildSeedScript({ tables: [CHILD, table("parent")], seed: "a", scale: 1 });

		expect(tables.map((entry) => entry.table)).toEqual(["public.parent", "public.child"]);
	});

	test("a foreign key column stays within the rows of its parent, scaled", () => {
		const { script } = buildSeedScript({ tables: [table("parent"), CHILD], seed: "a", scale: 0.1 });

		expect(script).toContain("generate_series(1::bigint, 100)");
		expect(script).toContain("% 50)");
	});

	test("a table without a row estimate is skipped with a warning", () => {
		const result = buildSeedScript({ tables: [table("empty", { rows: -1 })], seed: "a", scale: 1 });

		expect(result.tables).toEqual([]);
		expect(result.warnings[0]).toContain("public.empty");
	});

	test("a column of an unsupported type is left to its default with a warning", () => {
		const columns = [
			...table("t").columns,
			{ name: "payload", type: "jsonb", notNull: false, nullFrac: 0, nDistinct: -1, correlation: 0, mcv: null },
		];
		const result = buildSeedScript({ tables: [table("t", { columns })], seed: "a", scale: 1 });

		expect(result.script).not.toContain('"payload"');
		expect(result.warnings.join()).toContain("public.t.payload");
	});

	test("most common values cover every distinct value without dividing by zero", () => {
		const flag = {
			name: "flag",
			type: "boolean",
			notNull: false,
			nullFrac: 0,
			nDistinct: 2,
			correlation: 0,
			mcv: { freqs: [0.7, 0.3] },
		};
		const { script } = buildSeedScript({ tables: [table("t", { columns: [flag] })], seed: "a", scale: 1 });

		expect(script).not.toContain("% 0)");
		expect(script).toContain("THEN");
	});

	test("most common values the snapshot carries become the literals of their bands", () => {
		const status = {
			name: "status",
			type: "text",
			notNull: false,
			nullFrac: 0,
			nDistinct: 3,
			correlation: 0,
			mcv: { freqs: [0.9, 0.0002], values: ["done", "o'brien"] },
		};
		const { script } = buildSeedScript({ tables: [table("t", { columns: [status] })], seed: "a", scale: 1 });

		expect(script).toContain("'done'::text");
		expect(script).toContain("'o''brien'::text");
	});
});
