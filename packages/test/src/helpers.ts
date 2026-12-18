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
