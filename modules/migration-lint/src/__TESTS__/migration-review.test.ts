import { describe, expect, test } from "bun:test";
import { reviewMigrations } from "../domain/migration-review.ts";

const BASE = `CREATE TABLE "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"email" varchar(255) NOT NULL,
	"name" varchar(80),
	"score" integer,
	"balance" numeric(10, 2),
	"team_id" integer
);
--> statement-breakpoint
CREATE TABLE "teams" ("id" serial PRIMARY KEY NOT NULL);`;

function lint(change: string, version = 18) {
	return reviewMigrations(
		[
			{ file: "drizzle/0000_base.sql", sql: BASE },
			{ file: "drizzle/0001_change.sql", sql: change },
		],
		version,
	);
}

function rulesOf(change: string, version = 18): string[] {
	return lint(change, version).findings.map((finding) => finding.rule);
}

describe("index_not_concurrent", () => {
	test("an index on an existing table blocks writes: flagged with a CONCURRENTLY rewrite", () => {
		const review = lint(`CREATE INDEX "users_email_idx" ON "users" USING btree ("email");`);
		const change = review.migrations[1]?.changes[0];

		expect(review.findings).toMatchObject([{ rule: "index_not_concurrent", file: "drizzle/0001_change.sql", line: 1 }]);
		expect(change?.lock).toBe("ShareLock");
		expect(change?.fix[0]).toBe(`CREATE INDEX CONCURRENTLY "users_email_idx" ON "users" USING btree ("email");`);
	});

	test("an index built concurrently, or on a table created in the same migration, is not flagged", () => {
		expect(rulesOf(`CREATE INDEX CONCURRENTLY "users_email_idx" ON "users" ("email");`)).toEqual([]);
		expect(
			rulesOf(`CREATE TABLE "posts" ("id" integer);\n--> statement-breakpoint\nCREATE INDEX "p" ON "posts" ("id");`),
		).toEqual([]);
	});

	test("the finding points at the statement's first line", () => {
		const review = lint(
			`ALTER TABLE "users" ADD COLUMN "bio" text;\n--> statement-breakpoint\nCREATE INDEX "n" ON "users" ("name");`,
		);

		expect(review.findings[0]?.line).toBe(3);
	});
});

describe("add_column_rewrite", () => {
	test("a comma inside an array default splits neither the columns nor the actions", () => {
		const added = `ALTER TABLE "users" ADD COLUMN "tags" text[] DEFAULT ARRAY['a', gen_random_uuid()::text], ADD COLUMN "n" int;`;
		const created = `CREATE TABLE "posts" ("tags" text[] DEFAULT ARRAY['a', 'b'], "n" int);\n--> statement-breakpoint\nALTER TABLE "posts" ALTER COLUMN "n" SET NOT NULL;`;

		expect(rulesOf(added)).toEqual(["add_column_rewrite"]);
		expect(lint(added).migrations[1]?.changes).toHaveLength(2);
		expect(rulesOf(created)).toEqual([]);
	});

	test("a volatile default, a serial, an identity or a stored generated column rewrites the table", () => {
		expect(rulesOf(`ALTER TABLE "users" ADD COLUMN "token" uuid DEFAULT gen_random_uuid() NOT NULL;`)).toEqual([
			"add_column_rewrite",
		]);
		expect(rulesOf(`ALTER TABLE "users" ADD COLUMN "position" serial NOT NULL;`)).toEqual(["add_column_rewrite"]);
		expect(rulesOf(`ALTER TABLE "users" ADD COLUMN "n" integer GENERATED ALWAYS AS IDENTITY;`)).toEqual([
			"add_column_rewrite",
		]);
		expect(rulesOf(`ALTER TABLE "users" ADD COLUMN "s2" integer GENERATED ALWAYS AS ("score" * 2) STORED;`)).toEqual([
			"add_column_rewrite",
		]);
	});

	test("a constant or now() default, even NOT NULL, is a catalog change on 13 to 19", () => {
		expect(rulesOf(`ALTER TABLE "users" ADD COLUMN "status" text DEFAULT 'new' NOT NULL;`, 13)).toEqual([]);
		expect(rulesOf(`ALTER TABLE "users" ADD COLUMN "at" timestamp DEFAULT now() NOT NULL;`)).toEqual([]);
		expect(rulesOf(`ALTER TABLE "users" ADD COLUMN "tags" text[] DEFAULT '{}'::text[];`)).toEqual([]);
	});

	test("a virtual generated column is a catalog change from PostgreSQL 18 on", () => {
		const virtual = `ALTER TABLE "users" ADD COLUMN "s2" integer GENERATED ALWAYS AS ("score" * 2);`;

		expect(rulesOf(virtual, 18)).toEqual([]);
		expect(lint(virtual, 17).migrations[1]?.changes[0]?.lock).toBeNull();
	});

	test("the rewrite adds the column bare, sets the default, then backfills", () => {
		const review = lint(`ALTER TABLE "users" ADD COLUMN "token" uuid DEFAULT gen_random_uuid() NOT NULL;`);

		expect(review.migrations[1]?.changes[0]?.fix.slice(0, 2)).toEqual([
			`ALTER TABLE "users" ADD COLUMN "token" uuid;`,
			`ALTER TABLE "users" ALTER COLUMN "token" SET DEFAULT gen_random_uuid();`,
		]);
	});
});

describe("column_type_rewrite", () => {
	test("integer to bigint rewrites the table", () => {
		expect(rulesOf(`ALTER TABLE "users" ALTER COLUMN "score" SET DATA TYPE bigint;`)).toEqual(["column_type_rewrite"]);
	});

	test("a binary coercible change, read from the earlier migrations, is not flagged", () => {
		expect(rulesOf(`ALTER TABLE "users" ALTER COLUMN "name" SET DATA TYPE varchar(120);`)).toEqual([]);
		expect(rulesOf(`ALTER TABLE "users" ALTER COLUMN "name" SET DATA TYPE text;`)).toEqual([]);
		expect(rulesOf(`ALTER TABLE "users" ALTER COLUMN "balance" SET DATA TYPE numeric(12, 2);`)).toEqual([]);
	});

	test("a shrink, a USING clause or a column whose type khazad never saw is flagged", () => {
		expect(rulesOf(`ALTER TABLE "users" ALTER COLUMN "name" SET DATA TYPE varchar(40);`)).toEqual([
			"column_type_rewrite",
		]);
		expect(rulesOf(`ALTER TABLE "users" ALTER COLUMN "name" SET DATA TYPE text USING "name"::text;`)).toEqual([
			"column_type_rewrite",
		]);
		expect(rulesOf(`ALTER TABLE "orders" ALTER COLUMN "note" SET DATA TYPE text;`)).toEqual(["column_type_rewrite"]);
	});
});

describe("set_not_null_scan", () => {
	test("SET NOT NULL on an existing table scans it under ACCESS EXCLUSIVE", () => {
		const review = lint(`ALTER TABLE "users" ALTER COLUMN "name" SET NOT NULL;`);

		expect(review.findings.map((finding) => finding.rule)).toEqual(["set_not_null_scan"]);
		expect(review.migrations[1]?.changes[0]?.fix).toHaveLength(4);
	});

	test("after a validated CHECK (column IS NOT NULL) it skips the scan", () => {
		const steps = [
			`ALTER TABLE "users" ADD CONSTRAINT "users_name_nn" CHECK ("name" IS NOT NULL) NOT VALID;`,
			`ALTER TABLE "users" VALIDATE CONSTRAINT "users_name_nn";`,
			`ALTER TABLE "users" ALTER COLUMN "name" SET NOT NULL;`,
		];

		expect(rulesOf(steps.join("\n"))).toEqual([]);
		expect(rulesOf([steps[0], steps[2]].join("\n"))).toEqual(["set_not_null_scan"]);
	});
});

describe("constraint_not_valid_missing", () => {
	test("a foreign key or a CHECK added valid scans the table under its lock", () => {
		expect(
			rulesOf(
				`ALTER TABLE "users" ADD CONSTRAINT "users_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;`,
			),
		).toEqual(["constraint_not_valid_missing"]);
		expect(rulesOf(`ALTER TABLE "users" ADD CONSTRAINT "score_positive" CHECK ("score" > 0);`)).toEqual([
			"constraint_not_valid_missing",
		]);
	});

	test("NOT VALID then VALIDATE CONSTRAINT is not flagged, nor a foreign key of a new table", () => {
		const safe = [
			`ALTER TABLE "users" ADD CONSTRAINT "fk" FOREIGN KEY ("team_id") REFERENCES "teams"("id") NOT VALID;`,
			`ALTER TABLE "users" VALIDATE CONSTRAINT "fk";`,
		];

		expect(rulesOf(safe.join("\n"))).toEqual([]);
		expect(
			rulesOf(
				`CREATE TABLE "posts" ("team_id" integer);\nALTER TABLE "posts" ADD CONSTRAINT "fk" FOREIGN KEY ("team_id") REFERENCES "teams"("id");`,
			),
		).toEqual([]);
	});

	test("the rewrite appends NOT VALID and validates in a later migration", () => {
		const review = lint(`ALTER TABLE "users" ADD CONSTRAINT "score_positive" CHECK ("score" > 0);`);

		expect(review.migrations[1]?.changes[0]?.fix).toContain(
			`ALTER TABLE "users" VALIDATE CONSTRAINT "score_positive";`,
		);
		expect(review.migrations[1]?.changes[0]?.fix[0]).toBe(
			`ALTER TABLE "users" ADD CONSTRAINT "score_positive" CHECK ("score" > 0) NOT VALID;`,
		);
	});
});

describe("unique_constraint_lock", () => {
	test("a UNIQUE or PRIMARY KEY constraint builds its index under ACCESS EXCLUSIVE", () => {
		expect(rulesOf(`ALTER TABLE "users" ADD CONSTRAINT "users_email_unique" UNIQUE("email");`)).toEqual([
			"unique_constraint_lock",
		]);
		expect(rulesOf(`ALTER TABLE "teams" ADD CONSTRAINT "teams_pk" PRIMARY KEY("id");`)).toEqual([
			"unique_constraint_lock",
		]);
	});

	test("USING INDEX of an index built concurrently is not flagged", () => {
		const safe = [
			`CREATE UNIQUE INDEX CONCURRENTLY "users_email_unique" ON "users" ("email");`,
			`ALTER TABLE "users" ADD CONSTRAINT "users_email_unique" UNIQUE USING INDEX "users_email_unique";`,
		];

		expect(rulesOf(safe.join("\n"))).toEqual([]);
	});
});

describe("statements khazad does not classify", () => {
	test("are listed with no lock and never flagged", () => {
		const review = lint(`CREATE TYPE "mood" AS ENUM('sad', 'ok');\nDROP INDEX "users_email_idx";`);

		expect(review.findings).toEqual([]);
		expect(review.migrations[1]?.changes.map((change) => change.kind)).toEqual([null, null]);
	});
});
