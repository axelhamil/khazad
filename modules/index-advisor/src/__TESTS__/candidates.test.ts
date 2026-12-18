import { describe, expect, test } from "bun:test";
import type { JsonObject } from "@packages/kit/values";
import {
	type Candidate,
	type ColumnUse,
	columnUses,
	type ExistingIndex,
	generateCandidates,
	orderWithoutScreening,
} from "../domain/candidates.ts";

const MAX_KEY_COLUMNS = 3;

function seqScan(alias: string, table: string, filter?: string): JsonObject {
	return {
		"Node Type": "Seq Scan",
		"Parent Relationship": "Outer",
		"Relation Name": table,
		Schema: "app",
		Alias: alias,
		Output: [`${alias}.id`],
		...(filter ? { Filter: filter } : {}),
	};
}

function sorted(sortKey: string[], child: JsonObject): JsonObject {
	return { "Node Type": "Sort", "Parent Relationship": "Outer", "Sort Key": sortKey, Plans: [child] };
}

function unlimited(root: JsonObject): JsonObject {
	return { Plan: root };
}

function explain(root: JsonObject): JsonObject {
	return { Plan: { "Node Type": "Limit", Plans: [root] } };
}

const TENANT_EVENTS = explain(sorted(["o.created_at DESC"], seqScan("o", "orders", "(o.tenant_id = 3)")));

const STATUS_TOTAL_SORT = explain(
	sorted(
		["o.created_at DESC"],
		seqScan("o", "orders", "(((o.status)::text = 'paid'::text) AND (o.total > '100'::numeric))"),
	),
);

const JOIN_GROUP = {
	Plan: {
		"Node Type": "Aggregate",
		"Group Key": ["c.email"],
		Plans: [
			{
				"Node Type": "Hash Join",
				"Hash Cond": "(o.customer_id = c.id)",
				Plans: [
					seqScan("o", "orders", "(o.total > '100'::numeric)"),
					{ "Node Type": "Hash", Plans: [seqScan("c", "customers", "(lower(c.email) = 'u1'::text)")] },
				],
			},
		],
	},
};

function names(candidates: Candidate[]): string[] {
	return candidates.map(
		(candidate) =>
			`${candidate.table}(${candidate.columns.map((column) => `${column.name}${column.order === "desc" ? " desc" : ""}`).join(", ")})`,
	);
}

function withoutScreening(plan: JsonObject): string[] {
	const uses = columnUses(plan);

	return names(orderWithoutScreening(generateCandidates(uses, [], MAX_KEY_COLUMNS), uses, MAX_KEY_COLUMNS));
}

function use(column: string, role: ColumnUse["role"]): ColumnUse {
	return { table: "app.t", column, role, tenant: column === "tenant_id", order: "asc" };
}

function index(columns: string[], options: { partial?: string; method?: string } = {}): ExistingIndex {
	return {
		name: `t_${columns.join("_")}_idx`,
		table: "app.orders",
		method: options.method ?? "btree",
		keys: columns.map((column) => {
			const [name = "", direction] = column.split(" ");

			return { column: name === "(expr)" ? undefined : name, order: direction === "desc" ? "desc" : "asc" };
		}),
		unique: false,
		partial: options.partial,
	};
}

describe("index candidates", () => {
	test("equality on tenant_id and sort on created_at gives (tenant_id, created_at) before (created_at, tenant_id)", () => {
		const candidates = names(generateCandidates(columnUses(TENANT_EVENTS), [], MAX_KEY_COLUMNS));

		expect(candidates).toEqual([
			"app.orders(tenant_id)",
			"app.orders(tenant_id, created_at desc)",
			"app.orders(created_at desc)",
			"app.orders(created_at desc, tenant_id)",
		]);
	});

	test("a range and a sort: both orders are candidates after the equality columns, range first and sort first", () => {
		const widest = generateCandidates(columnUses(STATUS_TOTAL_SORT), [], MAX_KEY_COLUMNS).filter(
			(candidate) => candidate.columns.length === 3,
		);

		expect(names(widest)).toEqual([
			"app.orders(status, total, created_at desc)",
			"app.orders(status, created_at desc, total)",
		]);
	});

	test("the sort first candidate keeps the ORDER BY columns in their order and directions, the range last", () => {
		const plan = explain(
			sorted(
				["o.priority DESC", "o.created_at"],
				seqScan("o", "orders", "((o.tenant_id = 3) AND (o.total > '100'::numeric))"),
			),
		);

		expect(names(generateCandidates(columnUses(plan), [], 4))).toContain(
			"app.orders(tenant_id, priority desc, created_at, total)",
		);
	});

	test("a sort column that also has a range goes before the other range column in the sort first candidate", () => {
		const filter = "((o.tenant_id = 3) AND (o.amount > 100) AND (o.created_at >= '2025-01-01'::date))";
		const plan = explain(sorted(["o.created_at DESC"], seqScan("o", "orders", filter)));
		const widest = generateCandidates(columnUses(plan), [], MAX_KEY_COLUMNS).filter(
			(candidate) => candidate.columns.length === 3,
		);

		expect(names(widest)).toEqual([
			"app.orders(tenant_id, amount, created_at desc)",
			"app.orders(tenant_id, created_at desc, amount)",
		]);
	});

	test("not screened, an equality, a range and an ORDER BY ... LIMIT: both widest orders first, then pairs, then single columns", () => {
		const generated = names(generateCandidates(columnUses(STATUS_TOTAL_SORT), [], MAX_KEY_COLUMNS));
		const ordered = withoutScreening(STATUS_TOTAL_SORT);

		expect(ordered.slice(0, 3)).toEqual([
			"app.orders(status, total, created_at desc)",
			"app.orders(status, created_at desc, total)",
			"app.orders(status, total)",
		]);
		expect(ordered.slice(-3)).toEqual(["app.orders(status)", "app.orders(total)", "app.orders(created_at desc)"]);
		expect([...ordered].sort()).toEqual([...generated].sort());
	});

	test("not screened, the two orders come before the candidates of a joined table", () => {
		const join = {
			"Node Type": "Nested Loop",
			Plans: [
				seqScan("c", "customers", "(c.region = 'eu'::text)"),
				seqScan("o", "orders", "(((o.status)::text = 'paid'::text) AND (o.total > '100'::numeric))"),
			],
		};

		expect(withoutScreening(explain(sorted(["o.created_at DESC"], join))).slice(0, 2)).toEqual([
			"app.orders(status, total, created_at desc)",
			"app.orders(status, created_at desc, total)",
		]);
	});

	test("not screened, any other query keeps the generated order", () => {
		const filtered = (filter: string) => sorted(["o.created_at DESC"], seqScan("o", "orders", filter));
		const others = [
			TENANT_EVENTS,
			explain(filtered("(o.total > '100'::numeric)")),
			explain(filtered("((o.tenant_id = 3) AND (o.created_at > '2025-01-01'::date))")),
			unlimited(filtered("((o.tenant_id = 3) AND (o.total > '100'::numeric))")),
			explain(seqScan("o", "orders", "((o.tenant_id = 3) AND (o.total > '100'::numeric))")),
		];

		for (const plan of others)
			expect(withoutScreening(plan)).toEqual(names(generateCandidates(columnUses(plan), [], MAX_KEY_COLUMNS)));
	});

	test("never more than 3 key columns, even with 5 used columns", () => {
		const uses = [
			use("a", "sort"),
			use("b", "range"),
			use("c", "equality"),
			use("d", "group"),
			use("tenant_id", "equality"),
		];
		const candidates = generateCandidates(uses, [], MAX_KEY_COLUMNS);

		expect(Math.max(...candidates.map((candidate) => candidate.columns.length))).toBe(3);
		expect(names(candidates.filter((candidate) => candidate.columns.length === 3))).toEqual([
			"app.t(tenant_id, c, b)",
			"app.t(tenant_id, c, a)",
		]);
		expect(Math.max(...generateCandidates(uses, [], 2).map((c) => c.columns.length))).toBe(2);
	});

	test("a candidate equal to an existing index is dropped", () => {
		const candidates = names(
			generateCandidates(columnUses(TENANT_EVENTS), [index(["tenant_id", "created_at desc"])], MAX_KEY_COLUMNS),
		);

		expect(candidates).not.toContain("app.orders(tenant_id, created_at desc)");
		expect(candidates).toContain("app.orders(created_at desc, tenant_id)");
	});

	test("directions cover forward or all reversed: an ASC index scanned backward serves a single DESC column, not a mixed order", () => {
		const backward = names(generateCandidates(columnUses(TENANT_EVENTS), [index(["created_at"])], MAX_KEY_COLUMNS));
		const reversed = names(
			generateCandidates(columnUses(TENANT_EVENTS), [index(["created_at", "tenant_id desc"])], MAX_KEY_COLUMNS),
		);
		const mixed = names(
			generateCandidates(columnUses(TENANT_EVENTS), [index(["tenant_id", "created_at"])], MAX_KEY_COLUMNS),
		);

		expect(backward).not.toContain("app.orders(created_at desc)");
		expect(reversed).not.toContain("app.orders(created_at desc, tenant_id)");
		expect(mixed).not.toContain("app.orders(tenant_id)");
		expect(mixed).toContain("app.orders(tenant_id, created_at desc)");
	});

	test("only a btree index covers a btree candidate: hash, GIN and BRIN drop nothing", () => {
		for (const method of ["hash", "gin", "brin"])
			expect(
				names(generateCandidates(columnUses(TENANT_EVENTS), [index(["tenant_id"], { method })], MAX_KEY_COLUMNS)),
			).toContain("app.orders(tenant_id)");
	});

	test("an expression key never covers a plain column, and it stops the prefix", () => {
		const candidates = names(
			generateCandidates(columnUses(TENANT_EVENTS), [index(["(expr)", "tenant_id"])], MAX_KEY_COLUMNS),
		);
		const after = names(
			generateCandidates(columnUses(TENANT_EVENTS), [index(["tenant_id", "(expr)"])], MAX_KEY_COLUMNS),
		);

		expect(candidates).toContain("app.orders(tenant_id)");
		expect(after).not.toContain("app.orders(tenant_id)");
		expect(after).toContain("app.orders(tenant_id, created_at desc)");
	});

	test("a candidate that is a strict prefix of an existing index is dropped", () => {
		const existing = [index(["status", "total", "created_at desc"])];
		const candidates = names(generateCandidates(columnUses(STATUS_TOTAL_SORT), existing, MAX_KEY_COLUMNS));

		expect(candidates).not.toContain("app.orders(status)");
		expect(candidates).not.toContain("app.orders(status, total)");
		expect(candidates).not.toContain("app.orders(status, total, created_at desc)");
		expect(candidates).toContain("app.orders(total)");
		expect(candidates).toContain("app.orders(total, status)");
	});

	test("a partial index covers only its predicate, so it drops no candidate", () => {
		const candidates = names(
			generateCandidates(
				columnUses(TENANT_EVENTS),
				[index(["tenant_id"], { partial: "(deleted_at IS NULL)" })],
				MAX_KEY_COLUMNS,
			),
		);

		expect(candidates).toContain("app.orders(tenant_id)");
	});

	test("the same plan gives the same candidate list in the same order", () => {
		const first = generateCandidates(columnUses(STATUS_TOTAL_SORT), [], MAX_KEY_COLUMNS);
		const shuffled = generateCandidates([...columnUses(STATUS_TOTAL_SORT)].reverse(), [], MAX_KEY_COLUMNS);

		expect(generateCandidates(columnUses(STATUS_TOTAL_SORT), [], MAX_KEY_COLUMNS)).toEqual(first);
		expect(shuffled).toEqual(first);
	});

	test("no used column gives an empty list", () => {
		expect(columnUses(explain(seqScan("o", "orders")))).toEqual([]);
		expect(generateCandidates([], [], MAX_KEY_COLUMNS)).toEqual([]);
	});

	test("join, group and range roles are read from a verbose plan, a column inside a function is not a use", () => {
		expect(columnUses(JOIN_GROUP)).toEqual([
			{ table: "app.customers", column: "email", role: "group", tenant: false, order: "asc" },
			{ table: "app.customers", column: "id", role: "join", tenant: false, order: "asc" },
			{ table: "app.orders", column: "customer_id", role: "join", tenant: false, order: "asc" },
			{ table: "app.orders", column: "total", role: "range", tenant: false, order: "asc" },
		]);
	});

	test("a hash or merge cond column inside a function, or behind another operator, is no join use", () => {
		const hashOn = (cond: string) => ({
			Plan: {
				"Node Type": "Hash Join",
				"Hash Cond": cond,
				Plans: [seqScan("o", "orders"), { "Node Type": "Hash", Plans: [seqScan("c", "customers")] }],
			},
		});

		expect(columnUses(hashOn("(lower(o.email) = lower(c.email))"))).toEqual([]);
		expect(
			columnUses({ Plan: { ...hashOn(""), "Node Type": "Merge Join", "Merge Cond": "(o.code ~<~ c.code)" } }),
		).toEqual([]);
	});

	test("the outer column of a nested loop index cond is a join use, the scanned one an equality", () => {
		const nestedLoop = {
			Plan: {
				"Node Type": "Nested Loop",
				Plans: [
					seqScan("c", "customers", "(c.status = 'vip'::text)"),
					{
						"Node Type": "Index Scan",
						"Parent Relationship": "Inner",
						"Relation Name": "orders",
						Schema: "app",
						Alias: "o",
						"Index Cond": "(o.customer_id = c.id)",
					},
				],
			},
		};

		expect(columnUses(nestedLoop)).toEqual([
			{ table: "app.customers", column: "id", role: "join", tenant: false, order: "asc" },
			{ table: "app.customers", column: "status", role: "equality", tenant: false, order: "asc" },
			{ table: "app.orders", column: "customer_id", role: "equality", tenant: false, order: "asc" },
		]);
	});

	test("a bitmap index scan under a nested loop takes the relation of its bitmap heap scan", () => {
		const nestedLoop = {
			Plan: {
				"Node Type": "Nested Loop",
				Plans: [
					seqScan("c", "customers", "(c.status = 'vip'::text)"),
					{
						"Node Type": "Bitmap Heap Scan",
						"Parent Relationship": "Inner",
						"Relation Name": "orders",
						Schema: "app",
						Alias: "o",
						Plans: [
							{
								"Node Type": "BitmapOr",
								Plans: [
									{
										"Node Type": "Bitmap Index Scan",
										"Index Name": "orders_customer_id_idx",
										"Index Cond": "(o.customer_id = c.id)",
									},
								],
							},
						],
					},
				],
			},
		};

		expect(columnUses(nestedLoop)).toEqual([
			{ table: "app.customers", column: "id", role: "join", tenant: false, order: "asc" },
			{ table: "app.customers", column: "status", role: "equality", tenant: false, order: "asc" },
			{ table: "app.orders", column: "customer_id", role: "equality", tenant: false, order: "asc" },
		]);
	});
});
