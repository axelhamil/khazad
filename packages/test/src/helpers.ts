import { join } from "node:path";
import { isObject } from "@packages/kit/values";
import { SQL } from "bun";
import { CHECKOUT_ID, checkoutContainer } from "./checkout.ts";

const PG_SCRIPT = join(import.meta.dir, "..", "pg.sh");
const PG_ENV = { ...process.env, KHAZAD_TEST_CHECKOUT: CHECKOUT_ID };

/** The repo's `fixtures/` directory: seeds, snippets and the Drizzle fixture app. */
export const FIXTURES = join(import.meta.dir, "..", "..", "..", "fixtures");

/** URL of the throwaway container for a major version, undefined when it is not running. */
export function containerUrl(major: number): string | undefined {
	const result = Bun.spawnSync(["docker", "port", checkoutContainer(`khazad-test-pg${major}`), "5432/tcp"]);
	const port = /:(\d+)/.exec(result.stdout.toString())?.[1];

	return result.exitCode === 0 && port ? `postgres://postgres:khazad@127.0.0.1:${port}/khazad_test` : undefined;
}

/** Recreates the throwaway containers so every run starts from an empty database. */
export function startContainers(): void {
	const up = Bun.spawnSync([PG_SCRIPT, "up"], { env: PG_ENV, stdout: "inherit", stderr: "inherit" });

	if (up.exitCode !== 0) throw new Error("packages/test/pg.sh up failed");
}

/** Removes the throwaway containers. */
export function stopContainers(): void {
	Bun.spawnSync([PG_SCRIPT, "down"], { env: PG_ENV, stdout: "inherit", stderr: "inherit" });
}

/** Runs SQL that commits, on a test container only (fixtures for audit). */
export async function commitSql(url: string, text: string): Promise<void> {
	const client = new SQL({ url, max: 1 });

	try {
		await client.unsafe(text).simple();
	} finally {
		await client.close();
	}
}

/** Reads a nested value by path, for assertions on JSON output. */
export function at(value: unknown, ...path: (string | number)[]): unknown {
	return path.reduce<unknown>((current, key) => {
		if (Array.isArray(current) && typeof key === "number") return current[key];

		return isObject(current) ? current[String(key)] : undefined;
	}, value);
}

/** Array at a path, [] when absent. */
export function listAt(value: unknown, ...path: (string | number)[]): unknown[] {
	const found = at(value, ...path);

	return Array.isArray(found) ? found : [];
}

/**
 * Digest of every table of the `public` schema (row count and md5 of its ordered rows) plus the names of its
 * relations, triggers and functions, to prove that a run left nothing behind: equal before and after.
 * Its own queries stay out of `pg_stat_statements`, so the autopilot never picks them.
 */
export async function databaseContent(url: string): Promise<Record<string, string>> {
	const client = new SQL({ url, max: 1 });

	try {
		await client.unsafe("SET pg_stat_statements.track = 'none'");

		const tables = await client.unsafe(
			"SELECT oid::regclass::text AS name FROM pg_class WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace ORDER BY 1",
		);
		const [schema] = await client.unsafe(
			`SELECT string_agg(name, ',' ORDER BY name) AS digest FROM (
			   SELECT relname::text AS name FROM pg_class WHERE relnamespace = 'public'::regnamespace
			   UNION ALL SELECT tgname::text FROM pg_trigger
			   UNION ALL SELECT proname::text FROM pg_proc WHERE pronamespace = 'public'::regnamespace) s`,
		);
		const content: Record<string, string> = { schema: String(schema.digest) };

		for (const { name } of tables) {
			const [row] = await client.unsafe(
				`SELECT count(*) || ' ' || md5(coalesce(string_agg(t::text, ',' ORDER BY t::text), '')) AS digest FROM ONLY ${name} t`,
			);

			content[name] = String(row.digest);
		}

		return content;
	} finally {
		await client.close();
	}
}
