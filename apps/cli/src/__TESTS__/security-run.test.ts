import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { parseEnvelope } from "@packages/contract/envelope";
import { at, containerUrl, FIXTURES, listAt } from "@packages/test/helpers";
import { useContainers } from "./containers.ts";
import { khazad } from "./spawn-khazad.ts";

const EVAL = join(FIXTURES, "eval");
const EVAL_APP = join(EVAL, "drizzle-app");
const SEEDED_ORDERS = 6;
const TIMEOUT = 60_000;
let url = "";

useContainers(() => {
	url = containerUrl(18) ?? "";
});

async function runSnippet(snippet: string): Promise<unknown> {
	const { stdout, stderr } = await khazad([
		"drizzle",
		join(EVAL, "defects", snippet),
		"--repo",
		EVAL_APP,
		"--run",
		"--url",
		url,
		"--setup",
		join(EVAL, "schema.sql"),
		"--setup",
		join(EVAL, "defects", "lost-filter-seed.sql"),
		"--runs",
		"1",
		"--json",
	]);
	const envelope = parseEnvelope(JSON.parse(stdout || "{}"));

	if (!envelope.ok) throw new Error(`drizzle --run failed: ${stderr}`);

	return envelope.result;
}

describe("where_may_be_undefined, run mode", () => {
	test(
		"the planted lost filter emits a select with no where that returns every seeded order",
		async () => {
			const output = await runSnippet("lost-filter.ts");
			const statement = String(at(output, "groups", 0, "sql"));

			expect(at(output, "captured")).toBe(1);
			expect(statement).toContain('from "orders"');
			expect(statement).not.toContain("where");
			expect(at(output, "measurements", 0, "explain", "custom", "rowCount")).toBe(SEEDED_ORDERS);
		},
		TIMEOUT,
	);

	test(
		"the guarded control rejects the empty filter set before any statement runs",
		async () => {
			const output = await runSnippet("lost-filter-guarded.ts");

			expect(at(output, "captured")).toBe(0);
			expect(listAt(output, "groups")).toEqual([]);
		},
		TIMEOUT,
	);
});
