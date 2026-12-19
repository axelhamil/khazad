import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type CommandResult, outputSchemas } from "@packages/contract/outputs";
import { CONTAINER_STOP_TIMEOUT } from "@packages/test/container";
import { at, commitSql, databaseContent, FIXTURES, listAt } from "@packages/test/helpers";
import { type HypopgServer, startHypopgContainer } from "@packages/test/hypopg-server";
import {
	adviseIndexCommand,
	compareCommand,
	drizzleCommand,
	explainCommand,
	investigateCommand,
	verifyCommand,
} from "./commands.ts";
import { runJson } from "./run-json.ts";

const TIMEOUT = 120_000;
const CONTAINER_TIMEOUT = 300_000;

let server: HypopgServer | undefined;
let url = "";
let scratch = "";

beforeAll(async () => {
	server = startHypopgContainer("khazad-test-writes-pg18");
	url = new URL(server.url).href.replace(/\/khazad$/, "/writes");
	scratch = mkdtempSync(join(tmpdir(), "khazad-writes-"));
	await commitSql(server.url, "CREATE DATABASE writes");
	await commitSql(url, "CREATE EXTENSION hypopg");
	await commitSql(url, await Bun.file(join(FIXTURES, "seed-writes.sql")).text());
}, CONTAINER_TIMEOUT);

afterAll(() => {
	server?.stop();
}, CONTAINER_STOP_TIMEOUT);

function sqlFile(name: string, text: string): string {
	const path = join(scratch, name);

	writeFileSync(path, text);

	return path;
}

async function explain(sql: string, ...args: string[]): Promise<CommandResult<"explain">> {
	return outputSchemas.explain.parse(
		await runJson(explainCommand, ["--url", url, "--write", "--runs", "3", "-e", sql, ...args]),
	);
}

async function compare(sql: string, ...args: string[]): Promise<CommandResult<"compare">> {
	return outputSchemas.compare.parse(
		await runJson(compareCommand, ["--url", url, "--write", "--runs", "3", "-e", sql, ...args]),
	);
}

async function verify(sql: string, ...args: string[]): Promise<CommandResult<"verify">> {
	return outputSchemas.verify.parse(
		await runJson(verifyCommand, ["--url", url, "--write", "--runs", "2", "-e", sql, ...args]),
	);
}

async function rewritten(sql: string, after: string, ...args: string[]) {
	const result = await verify(sql, "--after-file", sqlFile("after.sql", after), ...args);
	const sameRows = result.checks.find((check) => check.check === "same_rows" && check.scenario === "given");

	return { ...result, sameRows, decision: result.verdict.decision };
}

describe("a write is measured with what the plan does not show", () => {
	test(
		"the rows it changes are counted per table, RETURNING or not, with its WAL",
		async () => {
			const { custom } = await explain("UPDATE orders SET note = 'y' WHERE id <= 100");

			expect(custom.rowCount).toBe(0);
			expect(custom.changes).toEqual([
				{ table: "public.orders", inserted: 0, updated: 100, deleted: 0, hotUpdated: 100 },
			]);
			expect(custom.median.walRecords ?? 0).toBeGreaterThan(0);
		},
		TIMEOUT,
	);

	test(
		"a delete on a parent counts the blocks its foreign key check reads and names the unindexed key",
		async () => {
			const { custom } = await explain("DELETE FROM customers WHERE id = 4500");
			const finding = custom.findings.find((item) => item.rule === "fk_without_index");

			expect(custom.median.triggerBuffers ?? 0).toBeGreaterThan(500);
			expect(custom.changes?.map(({ table }) => table)).toEqual(["public.carts", "public.customers"]);
			expect(finding?.node).toBe("orders_customer_id_fkey");
			expect(finding?.numbers.calls).toBe(1);
		},
		TIMEOUT,
	);

	test(
		"a write whose foreign keys are indexed, and one that fires no check on them, get no finding",
		async () => {
			const indexed = await explain("DELETE FROM orders WHERE id = 1");
			const otherColumn = await explain("UPDATE customers SET credits = 0 WHERE id = 4500");

			expect(indexed.custom.findings.map(({ rule }) => rule)).not.toContain("fk_without_index");
			expect(otherColumn.custom.findings.map(({ rule }) => rule)).not.toContain("fk_without_index");
		},
		TIMEOUT,
	);

	test(
		"a deferred check runs with the statement, unless a setup sets the constraints itself",
		async () => {
			const trigger = "Trigger for constraint refunds_order_id_fkey";
			const measured = await explain("DELETE FROM orders WHERE id = 1");
			const deferred = sqlFile("deferred.sql", "SET CONSTRAINTS ALL DEFERRED;");
			const kept = await explain("DELETE FROM orders WHERE id = 1", "--setup", deferred);

			expect(measured.custom.textPlan).toContain(trigger);
			expect(kept.custom.textPlan).not.toContain(trigger);
		},
		TIMEOUT,
	);

	test(
		"an index used by the foreign key check alone counts as used and wins on buffers",
		async () => {
			const { verdict, after } = await compare(
				"DELETE FROM customers WHERE id = 4500",
				"--index",
				"CREATE INDEX ON orders (customer_id)",
			);

			expect(after.indexes[0]?.used).toBe(true);
			expect(verdict.decision).toBe("keep");
		},
		TIMEOUT,
	);

	test(
		"an index on the updated column shows the HOT updates it costs",
		async () => {
			const { before, after } = await compare(
				"UPDATE orders SET status = 'late' WHERE id % 500 = 1",
				"--index",
				"CREATE INDEX ON orders (status)",
			);

			expect(before.changes?.[0]?.hotUpdated).toBe(120);
			expect(after.changes?.[0]?.hotUpdated).toBe(0);
		},
		TIMEOUT,
	);
});

const PENDING = "UPDATE orders SET status = 'late' WHERE id IN (100, 200)";

describe("compare on a rewritten write", () => {
	test(
		"another set of rows with the same count and no RETURNING is rejected, the right set is not",
		async () => {
			const wrong = await compare(PENDING, "--after-file", sqlFile("wrong.sql", PENDING.replace("200", "300")));
			const right = await compare(
				"UPDATE orders SET status = 'late' WHERE id + 0 IN (100, 200)",
				"--after-file",
				sqlFile("right.sql", PENDING),
			);

			expect(wrong.verdict.rule).toBe("same results");
			expect(wrong.rowChanges?.status).toBe("fail");
			expect(right.rowChanges?.status).toBe("pass");
			expect(right.verdict.decision).toBe("keep");
		},
		TIMEOUT,
	);

	test(
		"an index keeps the rows: no capture unless --check-results asks for it",
		async () => {
			const index = ["--index", "CREATE INDEX ON orders (status)"];
			const statement = "UPDATE orders SET note = 'late' WHERE status = 'pending'";

			expect((await compare(statement, ...index)).rowChanges).toBeUndefined();
			expect((await compare(statement, ...index, "--check-results")).rowChanges?.status).toBe("pass");
		},
		TIMEOUT,
	);
});

describe("no name of the user's schema stands in for a captured row", () => {
	const marks = (value: number, where: string) => `UPDATE clashes SET v = ${value} WHERE ${where}`;

	test(
		"columns named n, o, content, to_jsonb or tg_argv: a wrong rewrite fails, the right one is kept",
		async () => {
			const wrong = await rewritten(marks(1, "k + 0 = 5"), marks(2, "k = 5"));
			const right = await rewritten(marks(1, "k + 0 = 5"), marks(1, "k = 5"));
			const others = await rewritten("DELETE FROM clashes WHERE k + 0 = 5", "DELETE FROM clashes WHERE k = 6");

			expect([wrong.sameRows?.status, wrong.decision]).toEqual(["fail", "reject"]);
			expect([right.sameRows?.status, right.sameRows?.reason, right.decision]).toEqual([
				"pass",
				expect.any(String),
				"keep",
			]);
			expect([others.sameRows?.status, others.decision]).toEqual(["fail", "reject"]);
		},
		TIMEOUT,
	);

	test(
		"returned columns that share a name are all compared, down to the microsecond, in their order",
		async () => {
			const returning = async (before: string, after: string) => {
				const update = "UPDATE clashes SET v = 1 WHERE id = 5 RETURNING";

				return (await rewritten(`${update} ${before}`, `${update} ${after}`)).sameRows?.status;
			};

			expect(await returning("id AS a, v AS a", "k AS a, v AS a")).toBe("pass");
			expect(await returning("id AS a, v AS a", "id + 1 AS a, v AS a")).toBe("fail");
			expect(await returning("id, v", "v, id")).toBe("fail");
			expect(
				await returning(
					"'2020-01-01 00:00:00.000001'::timestamp AS at",
					"'2020-01-01 00:00:00.000002'::timestamp AS at",
				),
			).toBe("fail");
			expect(await returning("'NaN'::float8 AS n", "NULL::float8 AS n")).toBe("fail");
		},
		TIMEOUT,
	);

	test(
		"a read that returns a column named t is compared on the whole row",
		async () => {
			const slow = "SELECT id, t FROM clashes WHERE k + 0 = 5";
			const other = await rewritten(slow, "SELECT id + 1 AS id, t FROM clashes WHERE k = 5");
			const same = await rewritten(slow, "SELECT id, t FROM clashes WHERE k = 5");

			expect([other.sameRows?.status, other.decision]).toEqual(["fail", "reject"]);
			expect([same.sameRows?.status, same.decision]).toEqual(["pass", "keep"]);
		},
		TIMEOUT,
	);

	test(
		"a table with the name of the capture table is inconclusive, never read in its place",
		async () => {
			const table = sqlFile(
				"reserved.sql",
				"CREATE TABLE khazad_changes (id int PRIMARY KEY, v int); INSERT INTO khazad_changes SELECT g, 0 FROM generate_series(1, 20000) g; ANALYZE khazad_changes;",
			);
			const { sameRows, decision } = await rewritten(
				"UPDATE khazad_changes SET v = 1 WHERE id + 0 = 5",
				"UPDATE khazad_changes SET v = 2 WHERE id = 5",
				"--setup",
				table,
			);

			expect([sameRows?.status, decision]).toEqual(["inconclusive", "reject"]);
			expect(sameRows?.reason).toContain("khazad_changes");
		},
		TIMEOUT,
	);
});

describe("a bulk write does not pay for the dead rows of the runs before it", () => {
	const plain = "UPDATE ledger SET b = 1";
	const looked = (from: number) =>
		`UPDATE ledger SET b = CASE WHEN id > ${from} THEN (SELECT 1 FROM ledger x WHERE x.id = ledger.id) ELSE 1 END`;

	test(
		"the same work is noise, a 17 % gain is kept, a loss is rejected",
		async () => {
			const same = await rewritten(plain, `${plain} WHERE true`);
			const gain = await rewritten(looked(12_000), plain);
			const loss = await rewritten(plain, looked(8000));
			const statusOf = ({ checks }: CommandResult<"verify">) =>
				checks.find(({ check }) => check === "no_regression")?.status;

			expect([same.sameRows?.status, statusOf(same), same.decision]).toEqual(["pass", "pass", "reject"]);
			expect([gain.sameRows?.status, statusOf(gain), gain.decision]).toEqual(["pass", "pass", "keep"]);
			expect([loss.sameRows?.status, statusOf(loss), loss.decision]).toEqual(["pass", "fail", "reject"]);
		},
		TIMEOUT,
	);
});

describe("a bulk write whose plan changes on the dead rows of khazad's own runs", () => {
	test(
		"a self join that costs the same as the plain update on your table is neither kept nor a regression",
		async () => {
			const plain = "UPDATE copies SET b = 1";
			const joined = "UPDATE copies SET b = 1 FROM copies x WHERE x.id = copies.id";

			for (const [before, after] of [
				[joined, plain],
				[plain, joined],
			] as const) {
				await commitSql(url, "VACUUM FULL ANALYZE copies");

				const { checks, decision } = await rewritten(before, after);
				const regression = checks.find(({ check }) => check === "no_regression");

				expect([regression?.status, decision]).toEqual(["inconclusive", "reject"]);
				expect(regression?.reason).toContain("another plan");
			}
		},
		TIMEOUT,
	);
});

describe("a write is captured whoever runs it", () => {
	test(
		"a cascade and a SECURITY DEFINER trigger of another role are captured",
		async () => {
			const owned = sqlFile(
				"owned.sql",
				`CREATE ROLE khazad_writes_owner;
				 GRANT USAGE, CREATE ON SCHEMA public TO khazad_writes_owner;
				 CREATE TABLE parents (id int PRIMARY KEY, k int);
				 CREATE TABLE children (id int PRIMARY KEY, parent_id int REFERENCES parents ON DELETE CASCADE);
				 CREATE TABLE audited (id int);
				 INSERT INTO parents SELECT g, g FROM generate_series(1, 20000) g;
				 INSERT INTO children SELECT g, g FROM generate_series(1, 20000) g;
				 CREATE INDEX ON children (parent_id);
				 CREATE FUNCTION audit_parent() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS
				   $$ BEGIN INSERT INTO audited VALUES (OLD.id); RETURN NULL; END $$;
				 CREATE TRIGGER audit AFTER DELETE ON parents FOR EACH ROW EXECUTE FUNCTION audit_parent();
				 ALTER FUNCTION audit_parent() OWNER TO khazad_writes_owner;
				 ALTER TABLE parents OWNER TO khazad_writes_owner;
				 ALTER TABLE children OWNER TO khazad_writes_owner;
				 ALTER TABLE audited OWNER TO khazad_writes_owner;
				 ANALYZE parents, children;`,
			);
			const slow = "DELETE FROM parents WHERE id + 0 = 5";
			const same = await rewritten(slow, "DELETE FROM parents WHERE id = 5", "--setup", owned);
			const other = await rewritten(slow, "DELETE FROM parents WHERE id = 6", "--setup", owned);

			expect([same.sameRows?.status, same.sameRows?.reason, same.decision]).toEqual([
				"pass",
				expect.any(String),
				"keep",
			]);
			expect(same.sameRows?.numbers).toMatchObject({ removed_rows_before: 2, added_rows_before: 1 });
			expect(other.sameRows?.status).toBe("fail");
		},
		TIMEOUT,
	);
});

describe("a write that changes nothing proves nothing", () => {
	test(
		"a data-modifying CTE that deletes no row and returns its count is not kept",
		async () => {
			const gone = (where: string) =>
				`WITH d AS (DELETE FROM clashes WHERE ${where} RETURNING 1) SELECT count(*) FROM d`;
			const { verdict } = await rewritten(gone("k + 0 = -1"), gone("k = -2"));

			expect(verdict.decision).toBe("reject");
			expect(verdict.reason).toContain("not proved");
		},
		TIMEOUT,
	);
});

describe("a SELECT that writes through a function is compared as a write", () => {
	test(
		"other rows or another value fail, the same rows pass",
		async () => {
			const wrong = await rewritten("SELECT mark_slow(5, 1)", "SELECT mark_fast(6, 2)");
			const right = await rewritten("SELECT mark_slow(5, 1)", "SELECT mark_fast(5, 1)");
			const compared = await compare(
				"SELECT mark_slow(5, 1)",
				"--after-file",
				sqlFile("marked.sql", "SELECT mark_fast(5, 2)"),
			);

			expect([wrong.sameRows?.status, wrong.decision]).toEqual(["fail", "reject"]);
			expect(right.sameRows?.status).toBe("pass");
			expect(compared.rowChanges?.status).toBe("fail");
			expect(compared.verdict.decision).toBe("reject");
			expect(compared.before.changes).toEqual([
				expect.objectContaining({ table: "public.clashes", updated: 20, inserted: 0, deleted: 0 }),
			]);
		},
		TIMEOUT,
	);

	test(
		"what no counter nor trigger sees, a TRUNCATE inside the function, is inconclusive on either side",
		async () => {
			const read = "SELECT count(*) FROM clashes WHERE k = 5";
			const both = await rewritten("SELECT clear_feed(5)", "SELECT clear_feed(5) + 0");
			const added = await rewritten("SELECT count(*) FROM clashes WHERE k + 0 = 5", "SELECT clear_feed(5)");
			const plain = await rewritten("SELECT count(*) FROM clashes WHERE k + 0 = 5", read);

			expect([both.sameRows?.status, both.decision]).toEqual(["inconclusive", "reject"]);
			expect([added.sameRows?.status, added.decision]).toEqual(["inconclusive", "reject"]);
			expect(added.sameRows?.reason).toContain("public.feed");
			expect([plain.sameRows?.status, plain.decision]).toEqual(["pass", "keep"]);
		},
		TIMEOUT,
	);
});

describe("verify --write proves the same rows change to the same content", () => {
	test(
		"the same rows with another value fail, the same value pass",
		async () => {
			const slow = "UPDATE orders SET note = 'a' WHERE id + 0 = 100";
			const other = await rewritten(slow, "UPDATE orders SET note = 'b' WHERE id = 100");
			const same = await rewritten(slow, "UPDATE orders SET note = 'a' WHERE id = 100");

			expect([other.sameRows?.status, other.decision]).toEqual(["fail", "reject"]);
			expect([same.sameRows?.status, same.decision]).toEqual(["pass", "keep"]);
		},
		TIMEOUT,
	);

	test(
		"rows reached by a cascade, a trigger, a partition or a view are compared",
		async () => {
			const cases = [
				["DELETE FROM customers WHERE id + 0 = 4600", "DELETE FROM customers WHERE id = 4600"],
				["UPDATE documents SET body = 'x' WHERE id + 0 < 4", "UPDATE documents SET body = 'x' WHERE id < 4"],
				["UPDATE readings SET region = 'us' WHERE id + 0 = 2", "UPDATE readings SET region = 'us' WHERE id = 2"],
				["UPDATE readings SET value = 0 WHERE id + 0 = 2", "UPDATE readings_eu SET value = 0 WHERE id = 2"],
				[
					"UPDATE pro_customers SET credits = 9 WHERE id + 0 = 10",
					"UPDATE pro_customers SET credits = 9 WHERE id = 10",
				],
			];

			for (const [slow = "", fast = ""] of cases) {
				const { sameRows } = await rewritten(slow, fast);

				expect([fast, sameRows?.status]).toEqual([fast, "pass"]);
			}
		},
		TIMEOUT,
	);

	test(
		"a rewrite that skips what a trigger writes elsewhere fails",
		async () => {
			const slow = "UPDATE documents SET body = body, version = 2 WHERE id < 4";
			const { sameRows } = await rewritten(slow, "UPDATE documents SET version = 2 WHERE id < 3");

			expect(sameRows?.status).toBe("fail");
			expect(sameRows?.reason).toContain("public.document_history");
		},
		TIMEOUT,
	);

	test(
		"INSERT, ON CONFLICT, MERGE and a data-modifying CTE pass when equivalent and fail when not",
		async () => {
			const upsert = (qty: number) =>
				`INSERT INTO stock VALUES (1, ${qty}, 'a'), (90001, ${qty}, 'b') ON CONFLICT (sku) DO UPDATE SET qty = excluded.qty`;
			const merge = (qty: number) =>
				`MERGE INTO stock s USING (VALUES (1, ${qty}, 'a'), (90001, ${qty}, 'b')) f(sku, qty, label) ON s.sku = f.sku
				 WHEN MATCHED THEN UPDATE SET qty = f.qty WHEN NOT MATCHED THEN INSERT VALUES (f.sku, f.qty, f.label)`;
			const moved = (id: number) =>
				`WITH gone AS (DELETE FROM carts WHERE id = ${id} RETURNING id) INSERT INTO feed SELECT id, 1 FROM gone`;

			expect((await rewritten(upsert(5), merge(5))).sameRows?.status).toBe("pass");
			expect((await rewritten(upsert(5), merge(6))).sameRows?.status).toBe("fail");
			expect((await rewritten(moved(7), moved(7).replace("id = 7", "id = 7 AND true"))).sameRows?.status).toBe("pass");
			expect((await rewritten(moved(7), moved(8))).sameRows?.status).toBe("fail");
		},
		TIMEOUT,
	);

	test(
		"a rewrite that skips updates with no effect changes the same content and passes",
		async () => {
			const all = "UPDATE orders SET status = 'done' WHERE id <= 200";
			const { sameRows } = await rewritten(all, `${all} AND status <> 'done'`);

			expect(sameRows?.status).toBe("pass");
		},
		TIMEOUT,
	);

	test(
		"sequence, random uuid and clock values are named and left out, never a failure",
		async () => {
			const insert = "INSERT INTO logs (what) SELECT status FROM orders WHERE id + 0 <= 3";
			const same = await rewritten(insert, "INSERT INTO logs (what) SELECT status FROM orders WHERE id <= 3");
			const other = await rewritten(insert, "INSERT INTO logs (what) SELECT status FROM orders WHERE id <= 4");

			expect(same.sameRows?.status).toBe("pass");
			expect(same.sameRows?.excluded).toEqual(["public.logs.at", "public.logs.id", "public.logs.token"]);
			expect(other.sameRows?.status).toBe("fail");
		},
		TIMEOUT,
	);

	test(
		"a clock value the rewrite forgets, or rows picked at random, are inconclusive and never kept",
		async () => {
			const touch = "UPDATE logs SET what = 'x', at = clock_timestamp() WHERE id + 0 = 5";
			const forgotten = await rewritten(touch, "UPDATE logs SET what = 'x' WHERE id = 5");
			const picked = "UPDATE orders SET note = 'r' WHERE id IN (SELECT id FROM orders ORDER BY random() LIMIT 5)";
			const random = await rewritten(picked, `${picked} AND id > 0`);

			expect([forgotten.sameRows?.status, forgotten.decision]).toEqual(["inconclusive", "reject"]);
			expect([random.sameRows?.status, random.decision]).toEqual(["inconclusive", "reject"]);
		},
		TIMEOUT,
	);

	test(
		"rows no trigger can capture are inconclusive with the table named, and a rewrite of them is not kept",
		async () => {
			const { sameRows, decision } = await rewritten(
				"UPDATE animals SET name = 'x' WHERE id + 0 = 150",
				"UPDATE animals SET name = 'x' WHERE id = 150",
			);

			expect(sameRows?.status).toBe("inconclusive");
			expect(sameRows?.reason).toContain("public.dogs");
			expect(decision).toBe("reject");
		},
		TIMEOUT,
	);

	test(
		"a rewrite that changes no row on the given params is not kept: nothing is proved",
		async () => {
			const { sameRows, verdict } = await rewritten(
				"UPDATE orders SET note = 'x' WHERE id + 0 = -1",
				"UPDATE orders SET note = 'x' WHERE id = -1",
			);

			expect(sameRows?.status).toBe("pass");
			expect(verdict.decision).toBe("reject");
			expect(verdict.reason).toContain("not proved");
		},
		TIMEOUT,
	);

	test(
		"other RETURNING rows fail, even when the table ends the same",
		async () => {
			const update = "UPDATE orders SET note = 'x' WHERE id = 5 RETURNING id";
			const { sameRows } = await rewritten(update, update.replace("RETURNING id", "RETURNING id, note"));

			expect(sameRows?.status).toBe("fail");
			expect(sameRows?.reason).toContain("RETURNING");
		},
		TIMEOUT,
	);

	test(
		"an index on a write gets the same check and is kept",
		async () => {
			const result = await verify(
				"UPDATE orders SET note = 'late' WHERE status = 'pending'",
				"--index",
				"CREATE INDEX ON orders (status)",
			);

			expect(result.checks.map(({ check, status }) => [check, status])).toEqual([
				["same_rows", "pass"],
				["no_regression", "pass"],
				["generic_plan", "pass"],
				["write_cost", "pass"],
			]);
			expect(result.verdict.decision).toBe("keep");
		},
		TIMEOUT,
	);

	test(
		"a row lock is compared on the rows it returns, and a rewrite that drops the lock is not kept",
		async () => {
			const locked = "SELECT id FROM orders WHERE id + 0 = 100 FOR UPDATE";
			const same = await rewritten(locked, "SELECT id FROM orders WHERE id = 100 FOR UPDATE");
			const dropped = await rewritten(locked, "SELECT id FROM orders WHERE id = 100");

			expect([same.sameRows?.status, same.decision]).toEqual(["pass", "keep"]);
			expect([dropped.sameRows?.status, dropped.decision]).toEqual(["inconclusive", "reject"]);
		},
		TIMEOUT,
	);
});

test(
	"write_cost updates the indexed key to another value, so the index cost is not hidden by a HOT update",
	async () => {
		const result = await verify(
			"UPDATE orders SET note = 'late' WHERE status = 'pending'",
			"--index",
			"CREATE INDEX ON orders (status)",
		);
		const numbers = result.checks.find(({ check }) => check === "write_cost")?.numbers ?? {};

		expect(numbers.update_wal_records_with ?? 0).toBeGreaterThanOrEqual(
			(numbers.update_wal_records_without ?? 0) + 100,
		);
	},
	TIMEOUT,
);

async function investigated(sql: string, ...args: string[]) {
	const result = outputSchemas.investigate.parse(
		await runJson(investigateCommand, ["--url", url, "--write", "--runs", "1", "-e", sql, ...args]),
	);
	const [statement] = result.statements;
	const params = (name: string) => statement?.scenarios.find((scenario) => scenario.name === name)?.params;

	return { statement, hot: params("hot"), cold: params("cold") };
}

describe("investigate finds the values of a write whose literals are hidden", () => {
	test(
		"SET takes another value than the rows have, a key in WHERE takes a real row",
		async () => {
			const { statement, hot, cold } = await investigated("UPDATE orders SET status = $1 WHERE id = $2");

			expect(hot).toEqual(["pending", "1"]);
			expect(cold).toEqual(["done", "60000"]);
			expect(statement?.measurements.map(({ scenario, mode }) => `${scenario} ${mode}`)).toEqual([
				"hot custom",
				"hot generic",
				"cold custom",
				"cold generic",
			]);
		},
		TIMEOUT,
	);

	test(
		"INSERT takes new keys and real parents, tuple by tuple",
		async () => {
			const customers = await investigated(
				"INSERT INTO customers (id, email, plan, credits) VALUES ($1, $2, $3, $4), ($5, $6, $7, $8)",
			);
			const orders = await investigated("INSERT INTO orders VALUES ($1, $2, $3, $4, $5)");
			const literal = await investigated("INSERT INTO logs (what) SELECT $1 FROM feed LIMIT $2");

			expect([customers.hot?.[0], customers.hot?.[4]]).toEqual(["5001", "5002"]);
			expect(customers.hot?.[1]).not.toBe(customers.hot?.[5]);
			expect(customers.hot?.[2]).toBe("pro");
			expect(orders.hot?.[0]).toBe("60001");
			expect(literal.hot?.[1]).toBe("10");
		},
		TIMEOUT,
	);

	test(
		"an upsert and a MERGE meet a row that exists, then one that does not",
		async () => {
			const upsert = await investigated(
				"INSERT INTO stock (sku, qty, label) VALUES ($1, $2, $3) ON CONFLICT (sku) DO UPDATE SET qty = $4",
			);
			const merge = await investigated(
				`MERGE INTO stock s USING (VALUES ($1::int, $2::int)) f(sku, qty) ON s.sku = f.sku
				 WHEN MATCHED THEN UPDATE SET qty = f.qty WHEN NOT MATCHED THEN INSERT VALUES (f.sku, f.qty, $3)`,
			);

			expect([upsert.hot?.[0], upsert.cold?.[0]]).toEqual(["1", "20001"]);
			expect([merge.hot?.[0], merge.cold?.[0]]).toEqual(["1", "20001"]);
		},
		TIMEOUT,
	);

	test(
		"an upsert on a key of two columns takes the first row in the order of its index, not of its names",
		async () => {
			const members = sqlFile(
				"members.sql",
				"CREATE TABLE members (tenant_id int, email text, role text, UNIQUE (tenant_id, email)); INSERT INTO members VALUES (1, 'z', 'a'), (2, 'b', 'a'); ANALYZE members;",
			);
			const { hot } = await investigated(
				"INSERT INTO members (tenant_id, email, role) VALUES ($1, $2, $3) ON CONFLICT (tenant_id, email) DO UPDATE SET role = $4",
				...["--setup", members],
			);

			expect(hot?.slice(0, 2)).toEqual(["1", "z"]);
		},
		TIMEOUT,
	);

	test(
		"DELETE on a parent takes rows its foreign keys let go, and the missing index is found",
		async () => {
			const { hot, cold, statement } = await investigated("DELETE FROM customers WHERE id = $1");

			expect([hot, cold]).toEqual([["4001"], ["5000"]]);
			expect(statement?.findings.map(({ rule }) => rule)).toContain("fk_without_index");
		},
		TIMEOUT,
	);

	test(
		"expressions and counters take a plain value, a data-modifying CTE maps each statement",
		async () => {
			const counter = await investigated("UPDATE customers SET credits = credits + $1 WHERE id = $2");
			const moved = await investigated(
				"WITH gone AS (DELETE FROM carts WHERE id = $1 RETURNING id) INSERT INTO feed SELECT id, $2 FROM gone",
			);

			expect(counter.hot).toEqual(["1", "1"]);
			expect(moved.hot?.[0]).toBe("1");
		},
		TIMEOUT,
	);

	test(
		"a column several tables carry is the one of the query around its param",
		async () => {
			const merge = await investigated(
				`MERGE INTO stock s USING (SELECT * FROM feed WHERE sku = $1) f ON s.sku = f.sku
				 WHEN MATCHED THEN UPDATE SET qty = f.qty WHEN NOT MATCHED THEN INSERT VALUES (f.sku, f.qty, 'new')`,
			);
			const moved = await investigated(
				"WITH gone AS (DELETE FROM documents WHERE body = $1 RETURNING id, body) INSERT INTO document_history SELECT id, body FROM gone",
			);
			const columns = [merge, moved].map(({ statement }) => statement?.scenarios[0]?.values[0]?.column);

			expect(columns).toEqual(["public.feed.sku", "public.documents.body"]);
		},
		TIMEOUT,
	);

	test(
		"a write refused on the derived values asks for --params, a value nobody can find is named",
		async () => {
			await expect(investigated("DELETE FROM customers WHERE plan = $1")).rejects.toThrow(/--params/);
			await expect(investigated("DELETE FROM feed WHERE sku = ANY(string_to_array($1, ',')::int[])")).rejects.toThrow(
				/\$1 \(text\).*--params/,
			);
		},
		TIMEOUT,
	);
});

describe("advise-index on a write", () => {
	async function advised(sql: string) {
		const result = outputSchemas["advise-index"].parse(
			await runJson(adviseIndexCommand, ["--url", url, "--write", "--runs", "2", "-e", sql]),
		);

		return result.winner?.ddl;
	}

	test(
		"the WHERE of the write and the foreign key its delete checks each give their index",
		async () => {
			expect(await advised("UPDATE orders SET note = 'late' WHERE status = 'pending'")).toContain(
				'ON "public"."orders" ("status")',
			);
			expect(await advised("DELETE FROM customers WHERE id = 4500")).toContain('ON "public"."orders" ("customer_id")');
			expect(await advised("DELETE FROM orders WHERE id = 1")).toBeUndefined();
		},
		TIMEOUT,
	);
});

describe("drizzle measures the writes a snippet sends", () => {
	const drizzle = (snippet: string, ...args: string[]) =>
		runJson(drizzleCommand, [
			join(FIXTURES, "snippets", snippet),
			"--repo",
			join(FIXTURES, "drizzle-app"),
			"--url",
			url,
			"--setup",
			join(FIXTURES, "seed-users.sql"),
			"--runs",
			"1",
			...args,
		]);
	const changesOf = (measurement: unknown) => at(measurement, "explain", "custom", "changes", 0);

	test(
		"--run --write: the insert loop is one statement sent 3 times, each write is measured, none without --write",
		async () => {
			const output = await drizzle("run-writes.ts", "--run", "--write");
			const measurements = listAt(output, "measurements");
			const refused = listAt(await drizzle("run-writes.ts", "--run"), "measurements");

			expect(at(output, "groups", 0, "count")).toBe(3);
			expect(measurements.map(changesOf)).toEqual([
				{ table: "public.users", inserted: 1, updated: 0, deleted: 0, hotUpdated: 0 },
				expect.objectContaining({ table: "public.users", inserted: 0, updated: 400, deleted: 0 }),
				{ table: "public.users", inserted: 0, updated: 0, deleted: 400, hotUpdated: 0 },
			]);
			expect(refused.every((measurement) => String(at(measurement, "skipped")).includes("--write"))).toBe(true);
		},
		TIMEOUT,
	);

	test(
		"{ before, after }: a rewrite that updates other rows is rejected",
		async () => {
			const output = await drizzle("compare-writes.ts", "--write");

			expect(at(output, "rowChanges", "status")).toBe("fail");
			expect(at(output, "verdict", "rule")).toBe("same results");
		},
		TIMEOUT,
	);
});

describe("a verified write leaves nothing behind", () => {
	test(
		"every table and every schema object is identical before and after",
		async () => {
			const before = await databaseContent(url);
			const rewrite = await rewritten(
				"DELETE FROM customers WHERE lower(email) = 'c4600@example.com'",
				"DELETE FROM customers WHERE email = 'c4600@example.com'",
				"--index",
				"CREATE INDEX ON orders (customer_id)",
			);
			const merge = await verify(
				"MERGE INTO stock s USING feed f ON s.sku = f.sku WHEN MATCHED THEN UPDATE SET qty = f.qty WHEN NOT MATCHED THEN INSERT VALUES (f.sku, f.qty, 'new')",
				"--index",
				"CREATE INDEX ON feed (sku)",
			);

			expect(rewrite.sameRows?.status).toBe("pass");
			expect(merge.checks.length).toBeGreaterThan(0);
			expect(await databaseContent(url)).toEqual(before);
		},
		TIMEOUT,
	);
});

describe("a read stays read only in the hypothetical pass", () => {
	test(
		"a candidate that writes while hypopg plans it is refused, and nothing persists",
		async () => {
			await commitSql(
				url,
				"CREATE SEQUENCE planned_leaks; CREATE FUNCTION write_when_planned() RETURNS int LANGUAGE plpgsql IMMUTABLE AS $$ BEGIN RETURN nextval('planned_leaks'); END $$;",
			);

			const before = await databaseContent(url);
			const candidate = sqlFile("planned.sql", "SELECT id FROM orders WHERE id = write_when_planned()");
			const args = ["--url", url, "--runs", "1", "-e", "SELECT id FROM orders WHERE id = 1", "--after-file", candidate];

			await expect(runJson(compareCommand, [...args, "--index", "CREATE INDEX ON orders (id)"])).rejects.toThrow(
				/read-only transaction/,
			);

			expect(await databaseContent(url)).toEqual(before);
		},
		TIMEOUT,
	);
});
