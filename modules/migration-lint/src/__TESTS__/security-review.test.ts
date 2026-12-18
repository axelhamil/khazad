import { describe, expect, test } from "bun:test";
import { reviewMigrations } from "../domain/migration-review.ts";

const BASE = `CREATE TABLE "users" ("id" serial PRIMARY KEY NOT NULL, "email" varchar(255) NOT NULL);
--> statement-breakpoint
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "own_rows" ON "users" AS PERMISSIVE FOR SELECT TO public USING (true);`;

function lint(change: string) {
	return reviewMigrations(
		[
			{ file: "drizzle/0000_base.sql", sql: BASE },
			{ file: "drizzle/0001_change.sql", sql: change },
		],
		18,
	);
}

function rulesOf(change: string): string[] {
	return lint(change).findings.map((finding) => finding.rule);
}

describe("rls_disabled", () => {
	test("DISABLE or NO FORCE ROW LEVEL SECURITY is flagged at its file and line", () => {
		const review = lint(
			`ALTER TABLE "users" ADD COLUMN "bio" text;\n--> statement-breakpoint\nALTER TABLE "users" DISABLE ROW LEVEL SECURITY;`,
		);

		expect(review.findings).toMatchObject([
			{ rule: "rls_disabled", node: "users", file: "drizzle/0001_change.sql", line: 3 },
		]);
		expect(rulesOf(`ALTER TABLE "users" NO FORCE ROW LEVEL SECURITY;`)).toEqual(["rls_disabled"]);
	});

	test("ENABLE or FORCE ROW LEVEL SECURITY is not flagged", () => {
		expect(rulesOf(`ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;`)).toEqual([]);
		expect(rulesOf(`ALTER TABLE "users" FORCE ROW LEVEL SECURITY;`)).toEqual([]);
	});
});

describe("policy_dropped", () => {
	test("a dropped policy is flagged with its table", () => {
		const review = lint(`DROP POLICY IF EXISTS "own_rows" ON "users" CASCADE;`);

		expect(review.findings).toMatchObject([{ rule: "policy_dropped", node: "own_rows on users", line: 1 }]);
	});

	test("a policy dropped and created again in the same file is a replacement, not flagged", () => {
		expect(
			rulesOf(
				`DROP POLICY "own_rows" ON "users";\n--> statement-breakpoint\nCREATE POLICY "own_rows" ON "users" FOR SELECT USING (true);`,
			),
		).toEqual([]);
	});
});

describe("grants to PUBLIC", () => {
	test("a table, every table of a schema or a sequence granted to PUBLIC is public_table_grant", () => {
		expect(rulesOf(`GRANT SELECT, INSERT ON TABLE "users" TO PUBLIC;`)).toEqual(["public_table_grant"]);
		expect(rulesOf(`GRANT ALL ON ALL TABLES IN SCHEMA app TO app_role, PUBLIC;`)).toEqual(["public_table_grant"]);
		expect(rulesOf(`GRANT USAGE ON SEQUENCE users_id_seq TO public;`)).toEqual(["public_table_grant"]);
	});

	test("CREATE on a schema granted to PUBLIC is schema_create_to_public, USAGE is not", () => {
		expect(rulesOf(`GRANT CREATE ON SCHEMA app TO PUBLIC;`)).toEqual(["schema_create_to_public"]);
		expect(rulesOf(`GRANT ALL PRIVILEGES ON SCHEMA app TO PUBLIC;`)).toEqual(["schema_create_to_public"]);
		expect(rulesOf(`GRANT USAGE ON SCHEMA app TO PUBLIC;`)).toEqual([]);
	});

	test("default privileges granted to PUBLIC are public_default_privileges", () => {
		expect(rulesOf(`ALTER DEFAULT PRIVILEGES IN SCHEMA app GRANT SELECT ON TABLES TO PUBLIC;`)).toEqual([
			"public_default_privileges",
		]);
	});

	test("a grant to a named role, a revoke or a function grant is not flagged", () => {
		expect(rulesOf(`GRANT SELECT ON "users" TO app_role;`)).toEqual([]);
		expect(rulesOf(`REVOKE ALL ON "users" FROM PUBLIC;`)).toEqual([]);
		expect(rulesOf(`ALTER DEFAULT PRIVILEGES IN SCHEMA app REVOKE SELECT ON TABLES FROM PUBLIC;`)).toEqual([]);
		expect(rulesOf(`GRANT EXECUTE ON FUNCTION f() TO PUBLIC;`)).toEqual([]);
	});
});

describe("security_definer_search_path", () => {
	const body = "AS $$ SELECT count(*) FROM users $$";

	test("a SECURITY DEFINER function without SET search_path is flagged with its name", () => {
		const review = lint(
			`CREATE OR REPLACE FUNCTION app.user_count() RETURNS bigint LANGUAGE sql SECURITY DEFINER ${body};`,
		);

		expect(review.findings).toMatchObject([{ rule: "security_definer_search_path", node: "app.user_count" }]);
	});

	test("a pinned search_path, SECURITY INVOKER or the words inside the body are not flagged", () => {
		expect(
			rulesOf(
				`CREATE FUNCTION f() RETURNS bigint LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp ${body};`,
			),
		).toEqual([]);
		expect(rulesOf(`CREATE FUNCTION f() RETURNS bigint LANGUAGE sql SECURITY INVOKER ${body};`)).toEqual([]);
		expect(rulesOf(`CREATE FUNCTION f() RETURNS text LANGUAGE sql AS $$ SELECT 'SECURITY DEFINER' $$;`)).toEqual([]);
	});
});

describe("external_access_extension", () => {
	test("an extension that reaches the network or the files is flagged, another is not", () => {
		const review = lint(`CREATE EXTENSION IF NOT EXISTS "dblink";`);

		expect(review.findings).toMatchObject([{ rule: "external_access_extension", node: "dblink" }]);
		expect(rulesOf(`CREATE EXTENSION IF NOT EXISTS pgcrypto;`)).toEqual([]);
	});
});

describe("role attributes", () => {
	test("ALTER or CREATE ROLE granting SUPERUSER or BYPASSRLS is flagged", () => {
		expect(rulesOf(`ALTER ROLE app_role WITH SUPERUSER;`)).toEqual(["app_role_superuser"]);
		expect(rulesOf(`ALTER USER app_role BYPASSRLS;`)).toEqual(["app_role_bypass_rls"]);
		expect(rulesOf(`CREATE ROLE admin LOGIN SUPERUSER BYPASSRLS;`)).toEqual([
			"app_role_superuser",
			"app_role_bypass_rls",
		]);
	});

	test("NOSUPERUSER, NOBYPASSRLS or a role setting is not flagged", () => {
		expect(rulesOf(`ALTER ROLE app_role NOSUPERUSER NOBYPASSRLS;`)).toEqual([]);
		expect(rulesOf(`ALTER ROLE app_role SET search_path = app;`)).toEqual([]);
	});
});

describe("findings order", () => {
	test("lock and security findings of a file come in line order", () => {
		const review = lint(
			`ALTER TABLE "users" DISABLE ROW LEVEL SECURITY;\n--> statement-breakpoint\nCREATE INDEX "e" ON "users" ("email");`,
		);

		expect(review.findings.map((finding) => [finding.rule, finding.line])).toEqual([
			["rls_disabled", 1],
			["index_not_concurrent", 3],
		]);
	});
});
