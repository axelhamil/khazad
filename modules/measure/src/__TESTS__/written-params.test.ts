import { describe, expect, test } from "bun:test";
import { matchParams } from "../domain/param-matching.ts";
import { queryTables, targetRows, writtenParams } from "../domain/written-params.ts";

const orders = { name: "orders" };
const written = (sql: string) => Object.fromEntries(writtenParams(sql));

describe("writtenParams", () => {
	test("VALUES are matched by the column list, one tuple after the other", () => {
		expect(written("INSERT INTO orders (id, status) VALUES ($1, $2), (DEFAULT, $3)")).toEqual({
			1: { table: orders, column: "id", tuple: 0, bare: true, keys: "fresh" },
			2: { table: orders, column: "status", tuple: 0, bare: true, keys: "fresh" },
			3: { table: orders, column: "status", tuple: 1, bare: true, keys: "fresh" },
		});
	});

	test("without a column list, VALUES are matched by position", () => {
		expect(written("INSERT INTO app.orders VALUES ($1, now(), $2::int)")).toEqual({
			1: { table: { schema: "app", name: "orders" }, position: 1, tuple: 0, bare: true, keys: "fresh" },
			2: { table: { schema: "app", name: "orders" }, position: 3, tuple: 0, bare: true, keys: "fresh" },
		});
	});

	test("a comma inside an array literal is no value separator: the next param keeps its own column", () => {
		const insert = written("INSERT INTO tags (labels, user_id) VALUES (ARRAY[$1, $2]::text[], $3)");
		const update = written("UPDATE tags SET labels = ARRAY[$1, $2], (user_id, note) = ($3, $4) WHERE id = 1");
		const select = written("INSERT INTO tags (labels, user_id) SELECT ARRAY[[$1], [$2]], $3 FROM users");
		const columnsOf = (params: ReturnType<typeof written>) =>
			Object.values(params).map(({ column, bare }) => [column, bare]);

		expect(columnsOf(insert)).toEqual([
			["labels", false],
			["labels", false],
			["user_id", true],
		]);
		expect(columnsOf(update)).toEqual([
			["labels", false],
			["labels", false],
			["user_id", true],
			["note", true],
		]);
		expect(columnsOf(select)).toEqual([
			["labels", false],
			["labels", false],
			["user_id", true],
		]);
	});

	test("the select list of an INSERT is matched too, not its WHERE", () => {
		const params = written('INSERT INTO "orders" ("id", "status") SELECT id, $1 FROM carts WHERE id = $2');

		expect(params[1]).toEqual({ table: orders, column: "status", tuple: 0, bare: true, keys: "fresh" });
		expect(params[2]).toBeUndefined();
	});

	test("ON CONFLICT takes existing keys for VALUES, SET stays on the inserted table", () => {
		const params = written(
			"INSERT INTO orders (id) VALUES ($1) ON CONFLICT (id) DO UPDATE SET status = $2 WHERE orders.id > $3",
		);

		expect(params[1]?.keys).toBe("existing then fresh");
		expect(params[2]).toEqual({ table: orders, column: "status", tuple: 0, bare: true, keys: "fresh" });
		expect(params[3]).toBeUndefined();
	});

	test("SET reads every assignment up to its FROM, WHERE or RETURNING", () => {
		const params = written(
			"UPDATE orders o SET status = $1, total = total + $2, note = lower($3) FROM t WHERE t.id = $4",
		);

		expect(params[1]).toEqual({ table: orders, column: "status", tuple: 0, bare: true, keys: "fresh" });
		expect([params[2]?.column, params[2]?.bare]).toEqual(["total", false]);
		expect([params[3]?.column, params[3]?.bare]).toEqual(["note", false]);
		expect(params[4]).toBeUndefined();
	});

	test("SET (a, b) = ($1, $2) is matched column by column", () => {
		const params = written("UPDATE orders SET (status, note) = ($1, $2), total = $3 WHERE id = 1");

		expect([params[1]?.column, params[2]?.column, params[3]?.column]).toEqual(["status", "note", "total"]);
	});

	test("a VALUES source takes the names of its alias, on the written table", () => {
		const merge = written(
			`MERGE INTO stock s USING (VALUES ($1::int, $2), ($3, $4)) f(sku, qty) ON s.sku = f.sku
			 WHEN MATCHED THEN UPDATE SET qty = $5 WHEN NOT MATCHED THEN INSERT (sku, qty) VALUES (f.sku, $6)`,
		);
		const update = written(
			"UPDATE stock SET qty = v.qty FROM (VALUES ($1, $2)) AS v (sku, qty) WHERE stock.sku = v.sku",
		);
		const stock = { name: "stock" };

		expect(merge[1]).toEqual({ table: stock, column: "sku", tuple: 0, bare: true, keys: "existing then fresh" });
		expect([merge[4]?.column, merge[4]?.tuple]).toEqual(["qty", 1]);
		expect(merge[5]).toEqual({ table: stock, column: "qty", tuple: 0, bare: true, keys: "fresh" });
		expect(merge[6]).toEqual({ table: stock, column: "qty", tuple: 0, bare: true, keys: "fresh" });
		expect(update[1]).toEqual({ table: stock, column: "sku", tuple: 0, bare: true, keys: "existing" });
	});

	test("each write of a data-modifying CTE keeps its own table", () => {
		const params = written(
			"WITH gone AS (DELETE FROM carts WHERE id = $1 RETURNING id), kept AS (UPDATE stock SET qty = $2) INSERT INTO orders (id) VALUES ($3)",
		);

		expect([params[1], params[2]?.table, params[3]?.table]).toEqual([undefined, { name: "stock" }, orders]);
	});

	test("a read has none, a row lock and an upsert keyword are no table", () => {
		expect(written("SELECT 1 FROM orders o WHERE id = $1 FOR UPDATE OF o")).toEqual({});
		expect(matchParams("SELECT 1 FROM orders o WHERE o.id = $1 FOR UPDATE OF o").tables.get("o")).toEqual(orders);
		expect([...matchParams("DELETE FROM a USING b x WHERE x.id = $1").tables.keys()]).toEqual(["a", "x", "b"]);
	});
});

describe("queryTables", () => {
	const tables = (sql: string) =>
		Object.fromEntries([...queryTables(sql)].map(([param, aliases]) => [param, [...aliases.keys()]]));

	test("a param of a write belongs to the query around it, not to the whole statement", () => {
		expect(
			tables(
				"MERGE INTO stock s USING (SELECT * FROM feed WHERE sku = $1) f ON s.sku = f.sku WHEN MATCHED THEN DELETE",
			),
		).toEqual({ 1: ["feed"] });
		expect(
			tables(
				"WITH gone AS (DELETE FROM documents WHERE (body = $1 OR id < $2) RETURNING id) UPDATE orders o SET note = $3 WHERE id IN (SELECT id FROM gone WHERE id > $4)",
			),
		).toEqual({ 1: ["documents"], 2: ["documents"], 3: ["o", "orders"], 4: ["gone"] });
	});

	test("a read keeps its own resolution", () => {
		expect(tables("SELECT * FROM stock JOIN (SELECT * FROM feed WHERE sku = $1) f ON true")).toEqual({});
	});
});

describe("targetRows", () => {
	const columns = (sql: string) =>
		targetRows(sql).map(({ table, deletes, params }) => [
			table.name,
			deletes,
			params.map(({ match, nth }) => [match.param, match.column.column, nth]),
		]);

	test("the values an UPDATE or a DELETE compares with its own columns come from one row", () => {
		expect(columns("UPDATE orders SET note = $1 WHERE id = $2 AND (status = $3 OR total > $4)")).toEqual([
			[
				"orders",
				false,
				[
					[2, "id", 0],
					[3, "status", 0],
				],
			],
		]);
		expect(columns('DELETE FROM ONLY "orders" o USING carts c WHERE o.id IN ($1, $2) AND c.id = $3')).toEqual([
			[
				"orders",
				true,
				[
					[1, "id", 0],
					[2, "id", 1],
				],
			],
		]);
	});

	test("a comparison inside a subquery belongs to another table", () => {
		expect(columns("DELETE FROM orders WHERE customer_id IN (SELECT id FROM customers WHERE plan = $1)")).toEqual([
			["orders", true, []],
		]);
	});
});
