import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONTAINER_STOP_TIMEOUT } from "@packages/test/container";
import { commitSql, containerUrl, startContainers, stopContainers } from "@packages/test/helpers";
import { SQL } from "bun";
import { main } from "../main.ts";

const CONTAINERS_UP_TIMEOUT = 600_000;
const TIMEOUT = 180_000;
const SECRET = "needle@secret.example";
const ROWS = 40_000;

const SCHEMA = `
DROP TABLE IF EXISTS seed_events, seed_tenants CASCADE;
CREATE TABLE seed_tenants (id int PRIMARY KEY, name text NOT NULL);
CREATE TABLE seed_events (
	id bigint PRIMARY KEY,
	tenant_id int NOT NULL REFERENCES seed_tenants (id),
	status text NOT NULL,
	note text,
	created_at timestamptz NOT NULL
);
INSERT INTO seed_tenants SELECT g, 'tenant ' || g FROM generate_series(1, 500) g;
INSERT INTO seed_events
SELECT g, 1 + (g * 7) % 500,
       CASE WHEN g % 20 = 0 THEN 'pending' WHEN g % 20 = 1 THEN '${SECRET}' ELSE 'done' END,
       CASE WHEN g % 4 = 0 THEN NULL ELSE 'n' || g % 50 END,
       timestamptz '2025-01-01 00:00:00+00' + g * interval '1 minute'
FROM generate_series(1, ${ROWS}) g;
ANALYZE seed_tenants, seed_events;
`;

let url = "";
let dir = "";

beforeAll(async () => {
	startContainers();
	url = containerUrl(18) ?? "";
	await commitSql(url, SCHEMA);
}, CONTAINERS_UP_TIMEOUT);

afterAll(() => {
	stopContainers();
}, CONTAINER_STOP_TIMEOUT);

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "khazad-seed-"));
	mkdirSync(join(dir, ".git"));
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

async function query(text: string): Promise<Record<string, unknown>[]> {
	const client = new SQL({ url, max: 1 });

	try {
		return await client.unsafe(text);
	} finally {
		await client.close();
	}
}

async function snapshot(...extra: string[]): Promise<string> {
	const file = join(dir, "snapshot.json");

	expect(await main(["stats", "--snapshot", "--url", url, "--out", file, ...extra], dir)).toBe(0);

	return file;
}

async function seedScript(file: string, ...extra: string[]): Promise<string> {
	const out = join(dir, "seed.sql");

	expect(await main(["seed", "--from-stats", file, "--out", out, ...extra], dir)).toBe(0);

	return readFileSync(out, "utf8");
}

async function reseed(script: string): Promise<void> {
	await commitSql(url, `TRUNCATE seed_events, seed_tenants;\n${script}\nANALYZE seed_tenants, seed_events;`);
}

async function eventsHash(): Promise<unknown> {
	const [row] = await query("SELECT md5(string_agg(t::text, '|' ORDER BY id)) AS hash FROM seed_events t");

	return row?.hash;
}

async function columnStats(column: string) {
	const [row] = await query(
		`SELECT n_distinct::float8 AS n_distinct, null_frac::float8 AS null_frac, most_common_freqs::text AS freqs
		 FROM pg_stats WHERE tablename = 'seed_events' AND attname = '${column}'`,
	);

	const freqs = String(row?.freqs).replace(/[{}]/g, "").split(",").filter(Boolean).map(Number);

	return { distinct: Number(row?.n_distinct), nullFrac: Number(row?.null_frac), freqs };
}

describe("khazad stats --snapshot", () => {
	test(
		"holds planner numbers and no row value unless --with-mcv",
		async () => {
			const plain = readFileSync(await snapshot(), "utf8");

			expect(plain).not.toContain(SECRET);
			expect(plain).not.toContain("tenant 1");
			expect(JSON.parse(plain).withMcv).toBe(false);
			expect(plain).toContain("seed_events");

			const withValues = readFileSync(await snapshot("--with-mcv"), "utf8");

			expect(JSON.parse(withValues).withMcv).toBe(true);
			expect(withValues).toContain(SECRET);
		},
		TIMEOUT,
	);

	test(
		"an unknown table is a usage error",
		async () => {
			expect(await main(["stats", "--snapshot", "--url", url, "no_such_table"], dir)).toBe(2);
		},
		TIMEOUT,
	);

	test(
		"a partitioned table never analyzed itself takes its rows from its partitions, a named partition is not empty",
		async () => {
			await commitSql(
				url,
				`DROP TABLE IF EXISTS seed_parted CASCADE;
				 CREATE TABLE seed_parted (id int NOT NULL, kind int NOT NULL) PARTITION BY LIST (kind);
				 CREATE TABLE seed_parted_a PARTITION OF seed_parted FOR VALUES IN (1);
				 CREATE TABLE seed_parted_b PARTITION OF seed_parted FOR VALUES IN (2);
				 INSERT INTO seed_parted SELECT g, 1 + g % 2 FROM generate_series(1, 3000) g;
				 ANALYZE seed_parted_a, seed_parted_b;`,
			);

			try {
				const tables = async (...extra: string[]) =>
					JSON.parse(readFileSync(await snapshot(...extra), "utf8")).tables as { name: string; rows: number }[];
				const parent = (await tables("seed_parted")).find((table) => table.name === "seed_parted");
				const leaf = await tables("seed_parted_a");

				expect(parent?.rows).toBe(3000);
				expect(leaf.map((table) => table.name)).toEqual(["seed_parted_a"]);
			} finally {
				await commitSql(url, "DROP TABLE seed_parted CASCADE");
			}
		},
		TIMEOUT,
	);
});

describe("khazad seed", () => {
	test(
		"seeding twice with one seed gives identical table hashes, another seed another data",
		async () => {
			const file = await snapshot();
			const script = await seedScript(file, "--seed", "alpha");

			await reseed(script);
			const first = await eventsHash();

			await reseed(script);

			expect(await eventsHash()).toBe(first);

			await reseed(await seedScript(file, "--seed", "beta"));

			expect(await eventsHash()).not.toBe(first);
		},
		TIMEOUT,
	);

	test(
		"rows, distinct counts and null fractions stay within tolerance of the snapshot, children after parents",
		async () => {
			const before = {
				tenant: await columnStats("tenant_id"),
				note: await columnStats("note"),
				status: await columnStats("status"),
			};

			await reseed(await seedScript(await snapshot()));

			const [count] = await query("SELECT count(*)::int AS n FROM seed_events");
			const after = {
				tenant: await columnStats("tenant_id"),
				note: await columnStats("note"),
				status: await columnStats("status"),
			};

			expect(count?.n).toBe(ROWS);
			expect(Math.abs(after.tenant.distinct - before.tenant.distinct) / before.tenant.distinct).toBeLessThan(0.1);
			expect(Math.abs(after.note.nullFrac - before.note.nullFrac)).toBeLessThan(0.02);
			expect(after.status.freqs).toHaveLength(before.status.freqs.length);

			for (const [index, freq] of before.status.freqs.entries())
				expect(Math.abs((after.status.freqs[index] ?? 0) - freq)).toBeLessThan(0.02);
		},
		TIMEOUT,
	);

	test(
		"--scale multiplies the rows and a foreign key still holds",
		async () => {
			await reseed(await seedScript(await snapshot(), "--scale", "0.5"));

			const [count] = await query("SELECT count(*)::int AS n FROM seed_events");
			const [orphans] = await query(
				"SELECT count(*)::int AS n FROM seed_events e WHERE NOT EXISTS (SELECT 1 FROM seed_tenants t WHERE t.id = e.tenant_id)",
			);

			expect(count?.n).toBe(ROWS / 2);
			expect(orphans?.n).toBe(0);
		},
		TIMEOUT,
	);

	test(
		"--from-stats current reads pg_stats of the database",
		async () => {
			const out = join(dir, "current.sql");

			expect(await main(["seed", "--from-stats", "current", "--url", url, "--out", out, "seed_events"], dir)).toBe(0);

			expect(readFileSync(out, "utf8")).toContain('INSERT INTO "public"."seed_events"');
		},
		TIMEOUT,
	);

	test("a bad scale, a missing file or a missing source is a usage error", async () => {
		expect(await main(["seed", "--from-stats", join(dir, "none.json"), "--scale", "0"], dir)).toBe(2);
		expect(await main(["seed", "--from-stats", join(dir, "none.json")], dir)).toBe(2);
		expect(await main(["seed"], dir)).toBe(2);
	});
});
