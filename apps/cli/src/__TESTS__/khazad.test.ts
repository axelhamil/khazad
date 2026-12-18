import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnvelope } from "@packages/contract/envelope";
import { isObject, type JsonObject } from "@packages/kit/values";
import { readColumns } from "@packages/pg/catalog";
import { openSession } from "@packages/pg/connection";
import { assertLocalDatabase } from "@packages/pg/guard";
import { CONTAINER_STOP_TIMEOUT } from "@packages/test/container";
import { at, commitSql, containerUrl, FIXTURES, listAt, startContainers, stopContainers } from "@packages/test/helpers";
import { SQL } from "bun";
import { runCommand } from "../main.ts";
import {
	auditCommand,
	compareCommand,
	drizzleCommand,
	explainCommand,
	investigateCommand,
	probeCommand,
	statementsCommand,
	statsCommand,
} from "./commands.ts";
import { runJson } from "./run-json.ts";

const TIMEOUT = 60_000;
const EVENTS_SEED = join(FIXTURES, "seed-events.sql");
const TENANT_QUERY = "SELECT id, created_at FROM events WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 20";
let url18 = "";

const CONTAINERS_UP_TIMEOUT = 600_000;

beforeAll(() => {
	startContainers();
	url18 = containerUrl(18) ?? "";
}, CONTAINERS_UP_TIMEOUT);

afterAll(() => {
	stopContainers();
}, CONTAINER_STOP_TIMEOUT);

function rules(measurement: unknown): string[] {
	return listAt(measurement, "findings").map((finding) => String(at(finding, "rule")));
}

describe("safety", () => {
	test("refuses a production-looking or remote database, accepts local ones", () => {
		expect(() => assertLocalDatabase("postgres://u:p@localhost:5432/shop_prod")).toThrow(/production or staging/);
		expect(() => assertLocalDatabase("postgres://u:p@db.x.rds.amazonaws.com:5432/app")).toThrow(/cloud|not local/);
		expect(() => assertLocalDatabase("postgres://u:p@10.0.0.5:5432/app")).toThrow(/not local/);
		expect(() => assertLocalDatabase("postgres://postgres:p@127.0.0.1:5433/postgres")).not.toThrow();
		expect(() => assertLocalDatabase("postgres://u:p@db:5432/app_test")).not.toThrow();
	});

	test("rejects SQL that would escape the rolled-back transaction", async () => {
		await expect(runJson(explainCommand, ["--url", url18, "-e", "SELECT 1; COMMIT"])).rejects.toThrow(
			/transaction control/,
		);
		await expect(
			runJson(compareCommand, ["--url", url18, "-e", "SELECT 1", "--index", "CREATE INDEX CONCURRENTLY ON t (a)"]),
		).rejects.toThrow(/CONCURRENTLY cannot run in a transaction/);
		await expect(runJson(explainCommand, ["--url", url18, "-e", "DELETE FROM events"])).rejects.toThrow(/--write/);
	});

	test(
		"nothing persists after explain and compare with setup",
		async () => {
			await runJson(explainCommand, [
				"--url",
				url18,
				"--setup",
				EVENTS_SEED,
				"-e",
				"SELECT count(*) FROM events",
				"--runs",
				"1",
			]);
			await runJson(compareCommand, [
				"--url",
				url18,
				"--setup",
				EVENTS_SEED,
				"-e",
				"SELECT count(*) FROM events",
				"--index",
				"CREATE INDEX ON events (status)",
				"--runs",
				"1",
			]);

			const client = new SQL({ url: url18, max: 1 });
			const [row] = await client.unsafe("SELECT to_regclass('events') IS NULL AS gone");

			await client.close();
			expect(isObject(row) && row.gone).toBe(true);
		},
		TIMEOUT,
	);
});

describe("contract drift", () => {
	test(
		"a renamed optional field in real probe output fails parseEnvelope",
		async () => {
			const printed: unknown = JSON.parse(
				await runCommand(probeCommand, ["--url", url18, "--repo", FIXTURES, "--json"], FIXTURES),
			);
			const result = at(printed, "result");

			if (!isObject(printed) || !isObject(result)) throw new Error("probe --json did not print an envelope");

			const { repo, ...rest } = result;

			expect(repo).toBe(FIXTURES);
			expect(parseEnvelope(printed).ok).toBe(true);
			expect(() => parseEnvelope({ ...printed, result: { ...rest, repository: repo } })).toThrow();
		},
		TIMEOUT,
	);
});

describe("explain and compare", () => {
	test(
		"explain --json output parses with the explain schema and carries schemaVersion 1",
		async () => {
			const printed = await runCommand(explainCommand, ["--url", url18, "-e", "SELECT 1", "--json"], FIXTURES);
			const envelope = parseEnvelope(JSON.parse(printed));

			expect(envelope.schemaVersion).toBe(1);
			expect(envelope.command).toBe("explain");
			expect(envelope.connection?.source).toBe("--url");
		},
		TIMEOUT,
	);

	test(
		"seeded table: seq scan finding and warm medians",
		async () => {
			const output = await runJson(explainCommand, [
				"--url",
				url18,
				"--setup",
				EVENTS_SEED,
				"-e",
				TENANT_QUERY,
				"--params",
				"[46]",
			]);

			expect(rules(at(output, "custom"))).toContain("seq_scan_selective_filter");
			expect(Number(at(output, "custom", "median", "sharedHit"))).toBeGreaterThan(1000);
			expect(listAt(output, "custom", "runs")).toHaveLength(5);
		},
		TIMEOUT,
	);

	test(
		"matching index is kept with a real buffers drop, a useless one is rejected",
		async () => {
			const base = ["--url", url18, "--setup", EVENTS_SEED, "-e", TENANT_QUERY, "--params", "[46]", "--runs", "3"];
			const kept = await runJson(compareCommand, [
				...base,
				"--index",
				"CREATE INDEX ON events (tenant_id, created_at DESC)",
			]);
			const rejected = await runJson(compareCommand, [...base, "--index", "CREATE INDEX ON events (payload)"]);

			expect(at(kept, "verdict", "decision")).toBe("keep");
			expect(Number(at(kept, "verdict", "bufferChange"))).toBeLessThan(-0.5);
			expect(at(rejected, "verdict", "decision")).toBe("reject");
		},
		TIMEOUT,
	);

	test(
		"generic plan loses a partial index the custom plan uses",
		async () => {
			const output = await runJson(explainCommand, [
				"--url",
				url18,
				"--setup",
				EVENTS_SEED,
				"-e",
				"SELECT id FROM events WHERE status = $1 ORDER BY created_at LIMIT 10",
				"--params",
				'["pending"]',
				"--analyze",
				"events",
				"--setup",
				join(FIXTURES, "partial-index.sql"),
				"--generic",
				"--runs",
				"2",
			]);

			expect(at(output, "genericPlanDiffers")).toBe(true);
			expect(listAt(output, "custom", "indexesUsed")).toContain("events_pending_idx");
			expect(listAt(output, "generic", "indexesUsed")).not.toContain("events_pending_idx");
		},
		TIMEOUT,
	);

	test(
		"every PostgreSQL version says whether it would switch to the generic plan",
		async () => {
			const urls = [13, 16, 18, 19].flatMap((major) => containerUrl(major) ?? []);
			const setups = ["--setup", EVENTS_SEED, "--analyze", "events", "--setup", join(FIXTURES, "partial-index.sql")];
			const switches = async (url: string, query: string, params: string) => {
				const args = ["--url", url, ...setups, "-e", query, "--params", params, "--generic", "--runs", "1"];

				return at(await runJson(explainCommand, args), "generic", "switchesToGeneric");
			};

			expect(urls.length).toBeGreaterThanOrEqual(3);

			for (const url of urls) {
				const pending = "SELECT id FROM events WHERE status = $1 ORDER BY created_at LIMIT 10";

				expect(await switches(url, "SELECT created_at FROM events WHERE id = $1", "[42]")).toBe(true);
				expect(await switches(url, pending, '["pending"]')).toBe(false);
			}
		},
		TIMEOUT,
	);
});

describe("audit", () => {
	test(
		"finds a duplicate index, a redundant index and a foreign key without index",
		async () => {
			await commitSql(
				url18,
				`DROP SCHEMA IF EXISTS audit_fixture CASCADE;
				 CREATE SCHEMA audit_fixture;
				 CREATE TABLE audit_fixture.accounts (id int PRIMARY KEY);
				 CREATE TABLE audit_fixture.orders (id int PRIMARY KEY, account_id int REFERENCES audit_fixture.accounts, status text, created_at timestamptz);
				 CREATE INDEX orders_status_a ON audit_fixture.orders (status);
				 CREATE INDEX orders_status_b ON audit_fixture.orders (status);
				 CREATE INDEX orders_created ON audit_fixture.orders (created_at);
				 CREATE INDEX orders_created_status ON audit_fixture.orders (created_at, status);`,
			);

			try {
				const output = await runJson(auditCommand, ["--url", url18]);
				const names = (key: string, field: string) => listAt(output, key).map((row) => at(row, field));

				expect(names("duplicates", "index_name")).toContain("orders_status_a");
				expect(names("redundant", "index_name")).toContain("orders_created");
				expect(names("unindexedForeignKeys", "columns")).toContain("account_id");
			} finally {
				await commitSql(url18, "DROP SCHEMA audit_fixture CASCADE");
			}
		},
		TIMEOUT,
	);

	test(
		"a standalone unique index repeating a unique constraint is a duplicate, each duplicate reported once",
		async () => {
			await commitSql(
				url18,
				`DROP SCHEMA IF EXISTS audit_unique_twice CASCADE;
				 CREATE SCHEMA audit_unique_twice;
				 CREATE TABLE audit_unique_twice.users (id int PRIMARY KEY, email text NOT NULL,
				   CONSTRAINT users_email_unique UNIQUE (email));
				 CREATE UNIQUE INDEX users_email_idx ON audit_unique_twice.users (email);
				 CREATE INDEX users_email_plain ON audit_unique_twice.users (email);`,
			);

			try {
				const output = await runJson(auditCommand, ["--url", url18]);
				const flagged = listAt(output, "findings")
					.filter((finding) => at(finding, "rule") === "duplicate_index")
					.map((finding) => String(at(finding, "node")))
					.filter((node) => node.startsWith("users_email"));

				expect(flagged.sort()).toEqual(["users_email_idx", "users_email_plain"]);
			} finally {
				await commitSql(url18, "DROP SCHEMA audit_unique_twice CASCADE");
			}
		},
		TIMEOUT,
	);

	test(
		"an index backing a unique constraint is never reported unused, duplicate or redundant, its non-unique copy is",
		async () => {
			await commitSql(
				url18,
				`DROP SCHEMA IF EXISTS audit_unique CASCADE;
				 CREATE SCHEMA audit_unique;
				 CREATE TABLE audit_unique.accounts (id int PRIMARY KEY, handle text NOT NULL, region text,
				   CONSTRAINT accounts_handle_key UNIQUE (handle), CONSTRAINT accounts_handle_region_key UNIQUE (handle, region));
				 CREATE INDEX accounts_handle_idx ON audit_unique.accounts (handle);
				 CREATE INDEX accounts_region_idx ON audit_unique.accounts (region);`,
			);

			try {
				const output = await runJson(auditCommand, ["--url", url18]);
				const flagged = listAt(output, "findings").map((finding) => `${at(finding, "rule")}:${at(finding, "node")}`);

				expect(flagged).toContain("duplicate_index:accounts_handle_idx");
				expect(flagged).toContain("unused_index:accounts_region_idx");
				expect(flagged.filter((entry) => /accounts_handle_(region_)?key|accounts_pkey/.test(entry))).toEqual([]);
			} finally {
				await commitSql(url18, "DROP SCHEMA audit_unique CASCADE");
			}
		},
		TIMEOUT,
	);

	test(
		"the index proposed for a foreign key of a mixed-case table runs as given",
		async () => {
			await commitSql(
				url18,
				`DROP SCHEMA IF EXISTS audit_case CASCADE;
				 CREATE SCHEMA audit_case;
				 CREATE TABLE audit_case."Parent" (id int PRIMARY KEY);
				 CREATE TABLE audit_case."Child" (id int PRIMARY KEY, "parentId" int REFERENCES audit_case."Parent");`,
			);

			try {
				const text = await runCommand(auditCommand, ["--url", url18], FIXTURES);
				const proposal = text.match(/CREATE INDEX ON audit_case\.\S+ \([^)]*\);/)?.[0] ?? "";

				expect(proposal).toBe('CREATE INDEX ON audit_case."Child" ("parentId");');

				await commitSql(url18, proposal);
			} finally {
				await commitSql(url18, "DROP SCHEMA audit_case CASCADE");
			}
		},
		TIMEOUT,
	);
});

describe("audit --security", () => {
	const flagged = (output: unknown, rule: string) =>
		listAt(output, "security", "findings")
			.filter((finding) => at(finding, "rule") === rule)
			.map((finding) => at(finding, "node"));
	const notChecked = (output: unknown) => listAt(output, "security", "notChecked");

	test(
		"CREATE on schema public follows the version default: granted to PUBLIC on 13, revoked on 18",
		async () => {
			const url13 = containerUrl(13) ?? "";
			const on13 = await runJson(auditCommand, ["--url", url13, "--security"]);
			const on18 = await runJson(auditCommand, ["--url", url18, "--security"]);

			expect(flagged(on13, "schema_create_to_public")).toEqual(["public"]);
			expect(flagged(on18, "schema_create_to_public")).toEqual([]);
		},
		TIMEOUT,
	);

	test(
		"without an app role the role rules are listed as not checked; an unknown role is a usage error",
		async () => {
			const output = await runJson(auditCommand, ["--url", url18, "--security"]);
			const skipped = notChecked(output).flatMap((entry) => listAt(entry, "rules"));

			expect(skipped).toEqual([
				"app_role_superuser",
				"app_role_bypass_rls",
				"app_role_create_privileges",
				"app_role_owns_rls_table",
				"function_in_writable_schema",
				"tenant_table_without_rls",
				"rls_policy_tenant_drift",
			]);
			expect(at(output, "security", "appRole")).toBeNull();
			await expect(runJson(auditCommand, ["--url", url18, "--security", "--app-role", "no_such_role"])).rejects.toThrow(
				"no such role",
			);
		},
		TIMEOUT,
	);

	test(
		"tenant tables without RLS, RLS without policy and policies that read no tenant column are reported",
		async () => {
			const tenant = new URL(url18);

			await commitSql(url18, "DROP DATABASE IF EXISTS khazad_tenant");
			await commitSql(url18, "CREATE DATABASE khazad_tenant");
			tenant.pathname = "/khazad_tenant";
			await commitSql(
				tenant.href,
				`CREATE TABLE open_notes (id int, tenant_id int);
				 CREATE TABLE locked (id int, tenant_id int);
				 ALTER TABLE locked ENABLE ROW LEVEL SECURITY;
				 CREATE TABLE parents (id int, tenant_id int);
				 CREATE TABLE children (id int, tenant_id int, parent_id int, owner_id int);
				 ALTER TABLE children ENABLE ROW LEVEL SECURITY;
				 CREATE POLICY via_parent ON children USING (parent_id IN (SELECT id FROM parents WHERE tenant_id = 1));
				 CREATE TABLE drifted (id int, tenant_id int, owner_id int);
				 ALTER TABLE drifted ENABLE ROW LEVEL SECURITY;
				 CREATE POLICY own ON drifted USING (owner_id = 1);
				 CREATE TABLE leaky (id int, tenant_id int);
				 ALTER TABLE leaky ENABLE ROW LEVEL SECURITY;
				 CREATE POLICY tenant_iso ON leaky USING (tenant_id = 1);
				 CREATE POLICY public_read ON leaky FOR SELECT USING (true);
				 CREATE TABLE loose (id int, tenant_id int);
				 ALTER TABLE loose ENABLE ROW LEVEL SECURITY;
				 CREATE POLICY via_any_parent ON loose USING (EXISTS (SELECT 1 FROM parents p WHERE p.tenant_id = 1));
				 CREATE TABLE gated (id int, tenant_id int, owner_id int);
				 ALTER TABLE gated ENABLE ROW LEVEL SECURITY;
				 CREATE POLICY tenant_gate ON gated AS RESTRICTIVE USING (tenant_id = 1);
				 CREATE POLICY own ON gated USING (owner_id = 1);
				 CREATE TABLE half_gated (id int, tenant_id int, owner_id int);
				 ALTER TABLE half_gated ENABLE ROW LEVEL SECURITY;
				 CREATE POLICY tenant_gate ON half_gated AS RESTRICTIVE FOR SELECT USING (tenant_id = 1);
				 CREATE POLICY own ON half_gated USING (owner_id = 1);`,
			);

			try {
				const output = await runJson(auditCommand, [
					"--url",
					tenant.href,
					"--security",
					"--tenant-column",
					"tenant_id",
				]);

				expect(flagged(output, "tenant_table_without_rls")).toEqual(["public.open_notes", "public.parents"]);
				expect(flagged(output, "rls_enabled_without_policy")).toEqual(["public.locked"]);
				expect(flagged(output, "rls_policy_tenant_drift")).toEqual([
					"public.drifted",
					"public.half_gated",
					"public.leaky",
					"public.loose",
				]);
			} finally {
				await commitSql(url18, "DROP DATABASE khazad_tenant");
			}
		},
		TIMEOUT,
	);

	test(
		"a catalog the connecting role cannot read gives a not checked entry, never a silent pass",
		async () => {
			const locked = new URL(url18);

			await commitSql(url18, "DROP DATABASE IF EXISTS khazad_locked");
			await commitSql(url18, "CREATE DATABASE khazad_locked");
			await commitSql(
				url18,
				`DO $$ BEGIN
				   IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'khazad_reader') THEN
				     CREATE ROLE khazad_reader LOGIN PASSWORD 'khazad';
				   END IF;
				 END $$`,
			);
			locked.pathname = "/khazad_locked";
			await commitSql(locked.href, "REVOKE SELECT ON pg_catalog.pg_default_acl FROM PUBLIC");
			locked.username = "khazad_reader";

			try {
				const output = await runJson(auditCommand, ["--url", locked.href, "--security"]);
				const entry = notChecked(output).find((item) => listAt(item, "rules").includes("public_default_privileges"));

				expect(listAt(entry, "rules")).toEqual(["public_default_privileges"]);
				expect(String(at(entry, "reason"))).toContain("khazad_reader cannot read pg_catalog.pg_default_acl");
				expect(flagged(output, "public_default_privileges")).toEqual([]);
			} finally {
				await commitSql(url18, "DROP DATABASE khazad_locked");
			}
		},
		TIMEOUT,
	);
});

describe("catalog reads with --json", () => {
	const oddColumnNames = async (columns: string[]) => {
		const session = await openSession({
			resolved: { url: url18, source: "test" },
			statementTimeout: "30s",
			lockTimeout: "2s",
		});

		try {
			const rows = await session.transaction("read", (tx) => readColumns(tx, "public", "odd_columns", columns));

			return rows.map((row) => row.column_name);
		} finally {
			await session.close();
		}
	};

	test(
		"stats returns the relation, its indexes and its column statistics",
		async () => {
			await commitSql(
				url18,
				`DROP TABLE IF EXISTS stats_fixture;
				 CREATE TABLE stats_fixture (id int PRIMARY KEY, status text);
				 INSERT INTO stats_fixture SELECT g, CASE WHEN g % 10 = 0 THEN 'done' ELSE 'open' END FROM generate_series(1, 1000) g;
				 ANALYZE stats_fixture;`,
			);

			try {
				const output = await runJson(statsCommand, ["stats_fixture", "--url", url18]);

				expect(at(output, "table")).toBe("public.stats_fixture");
				expect(listAt(output, "indexes").map((row) => at(row, "name"))).toEqual(["stats_fixture_pkey"]);
				expect(listAt(output, "columns").map((row) => at(row, "column_name"))).toEqual(["id", "status"]);
			} finally {
				await commitSql(url18, "DROP TABLE IF EXISTS stats_fixture");
			}
		},
		TIMEOUT,
	);

	test(
		"stats --columns reads a column whose name holds a comma or a quote",
		async () => {
			await commitSql(
				url18,
				`DROP TABLE IF EXISTS odd_columns;
				 CREATE TABLE odd_columns ("a,b" int, "q""x" int, plain int);
				 INSERT INTO odd_columns SELECT g, g, g FROM generate_series(1, 100) g;
				 ANALYZE odd_columns;`,
			);

			try {
				const output = await runJson(statsCommand, ["odd_columns", "--url", url18, "--columns", "plain"]);
				const columns = await oddColumnNames(["a,b", 'q"x']);

				expect(listAt(output, "columns").map((row) => at(row, "column_name"))).toEqual(["plain"]);
				expect(columns).toEqual(["a,b", 'q"x']);
			} finally {
				await commitSql(url18, "DROP TABLE IF EXISTS odd_columns");
			}
		},
		TIMEOUT,
	);

	test(
		"stats of an inheritance parent lists each column once, with the statistics of the whole hierarchy",
		async () => {
			await commitSql(
				url18,
				`DROP TABLE IF EXISTS inherit_parent CASCADE;
				 CREATE TABLE inherit_parent (id int, kind text);
				 CREATE TABLE inherit_child () INHERITS (inherit_parent);
				 INSERT INTO inherit_parent SELECT g, 'parent' FROM generate_series(1, 100) g;
				 INSERT INTO inherit_child SELECT g, 'child' FROM generate_series(1, 100) g;
				 ANALYZE inherit_parent;`,
			);

			try {
				const output = await runJson(statsCommand, ["inherit_parent", "--url", url18]);
				const kinds = listAt(output, "columns").filter((row) => at(row, "column_name") === "kind");

				expect(listAt(output, "columns").map((row) => at(row, "column_name"))).toEqual(["id", "kind"]);
				expect(kinds.map((row) => at(row, "n_distinct"))).toEqual([2]);
			} finally {
				await commitSql(url18, "DROP TABLE IF EXISTS inherit_parent CASCADE");
			}
		},
		TIMEOUT,
	);

	test(
		"statements reads the sqlcommenter tags a query carries (Drizzle .comment()), decoded",
		async () => {
			await commitSql(
				url18,
				"CREATE EXTENSION IF NOT EXISTS pg_stat_statements; SELECT pg_stat_statements_reset(); SELECT 4242 AS tagged /*caller='orders.byUser',route='%2Forders'*/",
			);

			const output = await runJson(statementsCommand, ["--url", url18, "--limit", "100"]);
			const tagged = listAt(output, "rows").find((row) => String(at(row, "query")).includes("AS tagged"));

			expect(at(tagged, "tags")).toEqual({ caller: "orders.byUser", route: "/orders" });
		},
		TIMEOUT,
	);

	test(
		"statements returns the pg_stat_statements rows of the database",
		async () => {
			await commitSql(url18, "CREATE EXTENSION IF NOT EXISTS pg_stat_statements; SELECT count(*) FROM pg_class");

			const output = await runJson(statementsCommand, ["--url", url18]);

			expect(at(output, "available")).toBe(true);
			expect(listAt(output, "rows").length).toBeGreaterThan(0);
		},
		TIMEOUT,
	);
});

describe("audit and investigate index reads", () => {
	test(
		"no redundant proposal for a key collation or INCLUDE columns the longer index lacks; an invalid index covers no FK and makes no index redundant or duplicate",
		async () => {
			await commitSql(
				url18,
				`DROP SCHEMA IF EXISTS audit_edges CASCADE;
				 CREATE SCHEMA audit_edges;
				 CREATE TABLE audit_edges.p (id int PRIMARY KEY);
				 CREATE TABLE audit_edges.r (a text, b text, x int, y int, p_id int REFERENCES audit_edges.p);
				 CREATE INDEX r_a_c ON audit_edges.r (a COLLATE "C");
				 CREATE INDEX r_a_b ON audit_edges.r (a, b);
				 CREATE INDEX r_x_incl ON audit_edges.r (x) INCLUDE (y);
				 CREATE INDEX r_x_a ON audit_edges.r (x, a);
				 CREATE INDEX r_p_id ON audit_edges.r (p_id);
				 UPDATE pg_index SET indisvalid = false WHERE indexrelid = 'audit_edges.r_p_id'::regclass;
				 CREATE INDEX r_y ON audit_edges.r (y);
				 CREATE INDEX r_y_b ON audit_edges.r (y, b);
				 UPDATE pg_index SET indisvalid = false WHERE indexrelid = 'audit_edges.r_y_b'::regclass;
				 CREATE INDEX r_d_a ON audit_edges.r (b);
				 CREATE INDEX r_d_b ON audit_edges.r (b);
				 UPDATE pg_index SET indisvalid = false WHERE indexrelid = 'audit_edges.r_d_b'::regclass;`,
			);

			try {
				const output = await runJson(auditCommand, ["--url", url18]);
				const names = (key: string, field: string) => listAt(output, key).map((row) => at(row, field));

				expect(names("redundant", "index_name")).not.toContain("r_a_c");
				expect(names("redundant", "index_name")).not.toContain("r_x_incl");
				expect(names("redundant", "index_name")).not.toContain("r_y");
				expect(names("duplicates", "index_name")).not.toContain("r_d_a");
				expect(names("duplicates", "index_name")).toContain("r_d_b");
				expect(names("unindexedForeignKeys", "constraint_name")).toContain("r_p_id_fkey");
			} finally {
				await commitSql(url18, "DROP SCHEMA audit_edges CASCADE");
			}
		},
		TIMEOUT,
	);

	test(
		"investigate reads index facts of its own tables only: a DDL lock on another table's index does not block it",
		async () => {
			await commitSql(
				url18,
				`CREATE TABLE lock_mine (id int PRIMARY KEY, v int); INSERT INTO lock_mine SELECT g, g FROM generate_series(1, 100) g;
				 CREATE INDEX lock_mine_v ON lock_mine (v); CREATE INDEX lock_mine_v_id ON lock_mine (v, id);
				 CREATE TABLE lock_other (id int PRIMARY KEY, a int); CREATE INDEX lock_other_a ON lock_other (a);
				 ANALYZE lock_mine;`,
			);

			const holder = new SQL({ url: url18, max: 1 });
			const held = await holder.reserve();

			try {
				await held.unsafe("BEGIN");
				await held.unsafe("REINDEX INDEX lock_other_a");

				const output = await runJson(investigateCommand, [
					"--url",
					url18,
					"-e",
					"SELECT id FROM lock_mine WHERE v = $1",
					"--params",
					"[1]",
					"--runs",
					"1",
					"--lock-timeout",
					"500ms",
				]);
				const redundant = listAt(output, "statements", 0, "indexes")
					.filter((index) => listAt(index, "coveredBy").length > 0)
					.map((index) => at(index, "name"));

				expect(redundant).toEqual(["lock_mine_v"]);
			} finally {
				await held.unsafe("ROLLBACK");
				held.release();
				await holder.close();
				await commitSql(url18, "DROP TABLE IF EXISTS lock_mine, lock_other");
			}
		},
		TIMEOUT,
	);
});

describe("capabilities", () => {
	test("EXPLAIN options follow the server version", async () => {
		const options = async (major: number) => {
			const url = containerUrl(major);

			if (!url) return undefined;

			return listAt(await runJson(probeCommand, ["--url", url]), "server", "explainOptions");
		};
		const [v13, v16, v18, v19] = await Promise.all([options(13), options(16), options(18), options(19)]);

		expect(v13).toEqual(["WAL"]);
		expect(v16).toEqual(["WAL", "GENERIC_PLAN"]);
		expect(v18).toEqual(["WAL", "GENERIC_PLAN", "SERIALIZE", "MEMORY"]);

		if (v19) expect(v19).toContain("IO");
	});
});

describe("drizzle", () => {
	const repo = join(FIXTURES, "drizzle-app");
	const seed = join(FIXTURES, "seed-users.sql");

	test(
		"build mode: toSQL of the repo's drizzle feeds explain",
		async () => {
			const output = await runJson(drizzleCommand, [
				join(FIXTURES, "snippets", "build.ts"),
				"--repo",
				repo,
				"--url",
				url18,
				"--setup",
				seed,
				"--runs",
				"2",
			]);

			expect(at(output, "drizzle", "version")).toMatch(/^0\.45\./);
			expect(at(output, "groups", 0, "params")).toEqual(["lyon"]);
			expect(at(output, "groups", 0, "location")).toBeUndefined();
			expect(rules(at(output, "measurements", 0, "explain", "custom"))).toContain("seq_scan_selective_filter");
		},
		TIMEOUT,
	);

	test(
		"run mode: a loop of selects is grouped as one statement executed 5 times",
		async () => {
			const output = await runJson(drizzleCommand, [
				join(FIXTURES, "snippets", "run-loop.ts"),
				"--run",
				"--repo",
				repo,
				"--url",
				url18,
				"--setup",
				seed,
				"--runs",
				"1",
			]);

			expect(at(output, "captured")).toBe(5);
			expect(listAt(output, "groups")).toHaveLength(1);
			expect(at(output, "groups", 0, "count")).toBe(5);
			expect(at(output, "groups", 0, "location")).toEqual({ file: "snippets/run-loop.ts", line: 5 });
		},
		TIMEOUT,
	);

	test(
		"run mode: the N+1 finding carries the repository file and line of the loop call",
		async () => {
			const evalApp = join(FIXTURES, "eval", "drizzle-app");
			const output = await runJson(investigateCommand, [
				"--drizzle",
				join(FIXTURES, "eval", "defects", "n-plus-one.ts"),
				"--repo",
				evalApp,
				"--run",
				"--url",
				url18,
				"--setup",
				join(FIXTURES, "eval", "schema.sql"),
				"--runs",
				"1",
			]);
			const nPlusOne = listAt(output, "statements", 0, "findings").find(
				(finding) => at(finding, "rule") === "n_plus_one",
			);
			const repository = { file: "eval/drizzle-app/src/orders.repository.ts", line: 12 };

			expect(at(output, "statements", 0, "location")).toEqual(repository);
			expect(at(nPlusOne, "location")).toEqual(repository);
		},
		TIMEOUT,
	);

	describe("--scale-setup", () => {
		const evalApp = join(FIXTURES, "eval", "drizzle-app");
		const scaled = (snippet: string) =>
			runJson(drizzleCommand, [
				join(FIXTURES, "eval", "defects", snippet),
				"--run",
				"--repo",
				evalApp,
				"--url",
				url18,
				"--setup",
				join(FIXTURES, "eval", "schema.sql"),
				"--scale-setup",
				join(FIXTURES, "eval", "scale", "users-10.sql"),
				"--scale-setup",
				join(FIXTURES, "eval", "scale", "users-100.sql"),
			]);
		const ordersCounts = (output: JsonObject) =>
			listAt(output, "scaling")
				.filter((statement) => String(at(statement, "sql")).includes('"orders"'))
				.map((statement) => listAt(statement, "counts"));

		test(
			"the same snippet at scale 10 and 100 runs the orders statement 10 then 100 times: n_plus_one_scaling at the loop",
			async () => {
				const output = await scaled("n-plus-one-scaling.ts");
				const findings = listAt(output, "findings");

				expect(ordersCounts(output)).toEqual([[10, 100]]);
				expect(findings.map((finding) => at(finding, "rule"))).toEqual(["n_plus_one_scaling"]);
				expect(at(findings[0], "location")).toEqual({ file: "eval/drizzle-app/src/orders.repository.ts", line: 12 });
			},
			TIMEOUT,
		);

		test(
			"a bounded loop runs 3 queries at both scales: no finding",
			async () => {
				const output = await scaled("bounded-loop.ts");

				expect(ordersCounts(output)).toEqual([[3, 3]]);
				expect(listAt(output, "findings")).toEqual([]);
			},
			TIMEOUT,
		);

		test("one scale script is a usage error", async () => {
			await expect(
				runJson(drizzleCommand, [
					join(FIXTURES, "eval", "defects", "bounded-loop.ts"),
					"--run",
					"--repo",
					evalApp,
					"--url",
					url18,
					"--scale-setup",
					join(FIXTURES, "eval", "scale", "users-10.sql"),
				]),
			).rejects.toThrow("at least two scripts");
		});
	});
});

describe("investigate", () => {
	const seed = join(FIXTURES, "seed-orders.sql");
	const query = "SELECT o.id FROM orders o WHERE o.status = $1 AND customer_id = ANY($2) ORDER BY o.id LIMIT 100";

	test(
		"without --params, each $n gets hot and cold values from pg_stats of its column",
		async () => {
			const output = await runJson(investigateCommand, ["--url", url18, "--setup", seed, "-e", query, "--runs", "2"]);
			const values = (scenario: number, param: number) =>
				at(output, "statements", 0, "scenarios", scenario, "values", param);

			expect(at(output, "statements", 0, "scenarios", 0, "name")).toBe("hot");
			expect(at(output, "statements", 0, "scenarios", 0, "params", 0)).toBe("paid");
			expect(at(output, "statements", 0, "scenarios", 1, "params", 0)).toBe("refunded");
			expect(at(values(0, 0), "column")).toBe("public.orders.status");
			expect(at(values(0, 1), "operator")).toBe("= ANY");
			expect(listAt(output, "statements", 0, "scenarios", 0, "params", 1)).toHaveLength(1);
			expect(at(values(1, 0), "rule")).toBe("most_common_vals[3] (last)");
		},
		TIMEOUT,
	);

	test(
		"a statement normalized by pg_stat_statements gets a page size, its hidden literals and pg_stats values",
		async () => {
			const args = ["--setup", join(FIXTURES, "seed-teams.sql"), "--runs", "1"];
			const file = join(FIXTURES, "normalized-team-for-user.sql");
			const output = await runJson(investigateCommand, ["--url", url18, ...args, "--file", file]);
			const hot = listAt(output, "statements", 0, "scenarios", 0, "params");

			expect(hot).toEqual(["10", "10", "4000", "10", "[]", "true", "true", "true"]);
			expect(at(output, "statements", 0, "scenarios", 0, "values", 3, "operator")).toBe("LIMIT");
			expect(at(output, "statements", 0, "scenarios", 0, "values", 4, "type")).toBe("json");

			await expect(
				runJson(investigateCommand, ["--url", url18, ...args, "-e", "SELECT id FROM teams WHERE $1 > 0"]),
			).rejects.toThrow("$1 (integer) is not compared with a column");
		},
		TIMEOUT,
	);

	test(
		"--out with --json writes the same envelope as stdout",
		async () => {
			const dir = mkdtempSync(join(tmpdir(), "khazad-dossier-"));
			const out = join(dir, "dossier.json");
			const args = ["--url", url18, "--setup", seed, "-e", query, "--runs", "2", "--out", out, "--json"];

			try {
				const printed = parseEnvelope(JSON.parse(await runCommand(investigateCommand, args, FIXTURES)));
				const written = parseEnvelope(JSON.parse(readFileSync(out, "utf8")));

				expect(written.schemaVersion).toBe(1);
				expect(written.connection).toEqual(printed.connection);
				expect(written.server).toEqual(printed.server);
				expect(at(written.result, "statements", 0, "query")).toBe(at(printed.result, "statements", 0, "query"));
			} finally {
				await Bun.$`trash ${dir}`.quiet().nothrow();
			}
		},
		TIMEOUT,
	);

	test(
		"same input, same dossier: two runs give the same text once timings are masked",
		async () => {
			const args = ["--url", url18, "--setup", seed, "-e", query, "--runs", "2"];
			const mask = (text: string) =>
				text
					.replace(/actual time=[\d.]+\.\.[\d.]+/g, "actual time=T")
					.replace(/(Time|time)[:=] ?[\d.]+( ms)?/g, "$1=T")
					.replace(/ms=[\d.]+/g, "ms=T")
					.replace(/[\d.]+ m?s\b/g, "T")
					.replace(/\d+[smhd] ago/g, "A ago");
			const first = mask(await runCommand(investigateCommand, args, FIXTURES));
			const second = mask(await runCommand(investigateCommand, args, FIXTURES));

			const findingBuffers = (text: string) =>
				[...text.matchAll(/^- \S+ \([^)]*\): .* buffers=([\d,]+)/gm)].map((match) =>
					Number((match[1] ?? "0").replace(/,/g, "")),
				);
			const buffers = findingBuffers(first);

			expect(second).toBe(first);
			expect(buffers.length).toBeGreaterThan(1);
			expect(new Set(buffers).size).toBeGreaterThan(1);
			expect(buffers).toEqual([...buffers].sort((a, b) => b - a));
		},
		TIMEOUT,
	);
});

describe("quoted names", () => {
	test(
		"investigate reads the facts of a table whose name holds a double quote",
		async () => {
			try {
				await commitSql(
					url18,
					'CREATE TABLE "we""ird" (id int PRIMARY KEY); INSERT INTO "we""ird" SELECT generate_series(1, 100); ANALYZE "we""ird"',
				);

				const output = await runJson(investigateCommand, [
					"--url",
					url18,
					"-e",
					'SELECT id FROM "we""ird" WHERE id = $1',
					"--params",
					"[1]",
					"--runs",
					"1",
				]);

				expect(listAt(output, "statements", 0, "tables").map((table) => at(table, "table"))).toEqual(['we"ird']);
			} finally {
				await commitSql(url18, 'DROP TABLE IF EXISTS "we""ird"');
			}
		},
		TIMEOUT,
	);

	test(
		"investigate hints a runnable ANALYZE for a mixed-case table, then takes '' as its most common value",
		async () => {
			const args = ["--url", url18, "-e", 'SELECT id FROM "Mixed Case" WHERE c = $1', "--runs", "1"];

			try {
				await commitSql(
					url18,
					`CREATE TABLE "Mixed Case" (id int PRIMARY KEY, c text) WITH (autovacuum_enabled = false);
					 INSERT INTO "Mixed Case" SELECT g, CASE WHEN g % 10 < 6 THEN '' WHEN g % 10 < 8 THEN 'a' ELSE 'b' END
					 FROM generate_series(1, 1000) g`,
				);

				const failure = await runJson(investigateCommand, args).catch((error: unknown) => String(error));
				const hinted = /ANALYZE ("public"\."Mixed Case")/.exec(String(failure))?.[0];

				expect(hinted).toBe('ANALYZE "public"."Mixed Case"');

				await commitSql(url18, String(hinted));

				const output = await runJson(investigateCommand, args);

				expect(at(output, "statements", 0, "scenarios", 0, "params", 0)).toBe("");
				expect(at(output, "statements", 0, "scenarios", 0, "values", 0, "rule")).toBe("most_common_vals[1]");
			} finally {
				await commitSql(url18, 'DROP TABLE IF EXISTS "Mixed Case"');
			}
		},
		TIMEOUT,
	);
});

describe("stale statistics", () => {
	const staleRules = async (table: string, ...extra: string[]) => {
		const output = await runJson(investigateCommand, [
			"--url",
			url18,
			"-e",
			`SELECT v FROM ${table} WHERE id = $1`,
			"--params",
			"[1]",
			"--runs",
			"1",
			...extra,
		]);

		return listAt(output, "statements", 0, "findings")
			.map((finding) => String(at(finding, "rule")))
			.filter((rule) => rule === "stale_stats");
	};
	const countersReach = async (table: string, modified: number) => {
		const client = new SQL({ url: url18, max: 1 });

		try {
			for (let attempt = 0; attempt < 50; attempt++) {
				const [row] =
					await client`SELECT n_mod_since_analyze::int AS m FROM pg_stat_user_tables WHERE relname = ${table}`;

				if (isObject(row) && Number(row.m) >= modified) return;

				await Bun.sleep(200);
			}

			throw new Error(`n_mod_since_analyze of ${table} never reached ${modified}`);
		} finally {
			await client.close();
		}
	};

	test(
		"a seed analyzed in its own session is not stale once its counters flushed; 30 % rows inserted after ANALYZE are",
		async () => {
			try {
				await commitSql(
					url18,
					"CREATE TABLE stale_probe (id int PRIMARY KEY, v text); INSERT INTO stale_probe SELECT g, md5(g::text) FROM generate_series(1, 50000) g; ANALYZE stale_probe;",
				);
				await countersReach("stale_probe", 50_000);

				expect(await staleRules("stale_probe")).toEqual([]);

				await commitSql(url18, "INSERT INTO stale_probe SELECT g, md5(g::text) FROM generate_series(50001, 65000) g");
				await countersReach("stale_probe", 65_000);

				expect(await staleRules("stale_probe")).toEqual(["stale_stats"]);
			} finally {
				await commitSql(url18, "DROP TABLE IF EXISTS stale_probe");
			}
		},
		TIMEOUT,
	);

	test.each([
		["--analyze", "stale_analyzed"],
		["--setup", "stale_setup_analyzed"],
	])(
		"stale statistics stay reported by the dossier of a run that refreshes them with %s",
		async (option, table) => {
			const setup = join(mkdtempSync(join(tmpdir(), "khazad-stale-setup-")), "analyze.sql");

			try {
				await commitSql(
					url18,
					`CREATE TABLE ${table} (id int PRIMARY KEY, v text); INSERT INTO ${table} SELECT g, 'old' FROM generate_series(1, 1000) g`,
				);
				await commitSql(url18, `ANALYZE ${table}`);
				await commitSql(url18, `INSERT INTO ${table} SELECT g, 'new' FROM generate_series(1001, 50000) g`);
				await countersReach(table, 49_000);
				await Bun.write(setup, `ANALYZE ${table};\n`);

				expect(await staleRules(table, option, option === "--analyze" ? table : setup)).toEqual(["stale_stats"]);
			} finally {
				await commitSql(url18, `DROP TABLE IF EXISTS ${table}`);
			}
		},
		TIMEOUT,
	);

	test(
		"a VACUUM after 30 % new rows resets relpages and reltuples, the statistics stay stale",
		async () => {
			try {
				await commitSql(
					url18,
					"CREATE TABLE stale_vacuum (id int PRIMARY KEY, v text); INSERT INTO stale_vacuum SELECT g, 'old' FROM generate_series(1, 50000) g",
				);
				await commitSql(url18, "ANALYZE stale_vacuum");
				await commitSql(url18, "INSERT INTO stale_vacuum SELECT g, 'new' FROM generate_series(50001, 65000) g");
				await countersReach("stale_vacuum", 15_000);
				await commitSql(url18, "VACUUM stale_vacuum");

				expect(await staleRules("stale_vacuum")).toEqual(["stale_stats"]);
			} finally {
				await commitSql(url18, "DROP TABLE IF EXISTS stale_vacuum");
			}
		},
		TIMEOUT,
	);
});
