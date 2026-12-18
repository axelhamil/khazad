import { describe, expect, test } from "bun:test";
import { columnReferences, planNodes, planRelations } from "../plan-columns.ts";

const BITMAP_PLAN = {
	"Node Type": "Bitmap Heap Scan",
	"Relation Name": "orders",
	Schema: "app",
	Alias: "o",
	"Recheck Cond": "(o.customer_id = ANY ('{1,2}'::integer[]))",
	Filter: "((o.status IS NULL) AND ('5'::numeric < o.total) AND ((o.total + '1'::numeric) = '7'::numeric))",
	Plans: [
		{
			"Node Type": "Bitmap Index Scan",
			"Parent Relationship": "Outer",
			"Index Name": "orders_customer_id_idx",
			"Index Cond": "(o.customer_id = ANY ('{1,2}'::integer[]))",
		},
	],
};

const MERGE_PLAN = {
	"Node Type": "Merge Join",
	"Merge Cond": "(o.customer_id = customers.id)",
	Plans: [
		{ "Node Type": "Seq Scan", "Relation Name": "orders", Schema: "app", Alias: "o" },
		{ "Node Type": "Seq Scan", "Relation Name": "customers", Schema: "app", Alias: "customers" },
		{ "Node Type": "Seq Scan", "Relation Name": "orders", Schema: "audit", Alias: "orders_1" },
	],
};

function operators(expression: string, plan: Record<string, unknown>) {
	return columnReferences(expression, planRelations(plan)).map(
		(reference) => `${reference.schema}.${reference.name}.${reference.column} ${reference.operator ?? "-"}`,
	);
}

describe("plan columns", () => {
	test("relations are keyed by alias and keep the schema, the same table in two schemas stays apart", () => {
		expect([...planRelations(MERGE_PLAN).entries()]).toEqual([
			["o", { schema: "app", name: "orders" }],
			["customers", { schema: "app", name: "customers" }],
			["orders_1", { schema: "audit", name: "orders" }],
		]);
	});

	test("nodes are visited depth first, root included", () => {
		expect(planNodes(BITMAP_PLAN).map((node) => node["Node Type"])).toEqual(["Bitmap Heap Scan", "Bitmap Index Scan"]);
	});

	test("a column gets the comparison it is an operand of, on either side and through a cast", () => {
		expect(operators("((o.tenant_id = 3) AND ((o.status)::text = 'paid'::text))", BITMAP_PLAN)).toEqual([
			"app.orders.tenant_id =",
			"app.orders.status =",
		]);
		expect(operators(String(BITMAP_PLAN.Filter), BITMAP_PLAN)).toEqual([
			"app.orders.status -",
			"app.orders.total <",
			"app.orders.total -",
		]);
		expect(operators("(o.customer_id = ANY ('{1,2}'::integer[]))", BITMAP_PLAN)).toEqual(["app.orders.customer_id ="]);
		expect(operators("(lower(c.email) = 'u1'::text) AND (lower(o.status) = 'x')", BITMAP_PLAN)).toEqual([
			"app.orders.status -",
		]);
	});

	test("both sides of a join condition are references, offsets point at the column text", () => {
		const expression = String(MERGE_PLAN["Merge Cond"]);
		const references = columnReferences(expression, planRelations(MERGE_PLAN));

		expect(
			references.map((reference) => [reference.operator, expression.slice(reference.start, reference.end)]),
		).toEqual([
			["=", "o.customer_id"],
			["=", "customers.id"],
		]);
	});
});
