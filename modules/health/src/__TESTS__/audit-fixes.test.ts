import { describe, expect, test } from "bun:test";
import { UsageError } from "@packages/kit/errors";
import type { AuditFinding } from "../domain/audit-rules.ts";
import { withFixes } from "../services/audit-fixes.ts";

const FOREIGN_KEY: AuditFinding = {
	rule: "fk_without_index",
	node: "orders_user_id_fkey",
	hint: "foreign key orders_user_id_fkey",
	numbers: {},
	action: { kind: "add_index", schema: "public", table: "orders", columns: ["user_id"] },
};

const UNUSED: AuditFinding = {
	rule: "unused_index",
	node: "events_kind_idx",
	hint: "never scanned",
	numbers: {},
	action: { kind: "drop_index", index: "events_kind_idx", table: "events" },
};

const TARGET = { repo: "/repo", schema: ["/repo/schema.ts"] };

describe("audit fixes", () => {
	test("a foreign key gets the Drizzle line the renderer returns, named like drizzle-kit names it", async () => {
		const requests: unknown[] = [];
		const renderer = {
			render: async (input: unknown) => {
				requests.push(input);

				return { ddl: "CREATE INDEX ...", drizzleLine: 'index("orders_user_id_idx").on(table.userId)' };
			},
		};

		const [fixed] = await withFixes([FOREIGN_KEY], renderer, TARGET);

		expect(fixed?.fix).toBe('index("orders_user_id_idx").on(table.userId)');
		expect(requests).toEqual([
			{
				...TARGET,
				candidate: { table: "public.orders", columns: [{ name: "user_id", order: "asc" }] },
				name: "orders_user_id_idx",
			},
		]);
	});

	test("an index to drop gets a removal instruction, never SQL, and needs no repo", async () => {
		const renderer = {
			render: async () => {
				throw new Error("not called");
			},
		};

		const [fixed] = await withFixes([UNUSED], renderer, undefined);

		expect(fixed?.fix).toBe(
			'remove index("events_kind_idx") from the Drizzle table of events, then run drizzle-kit generate',
		);
	});

	test("a foreign key without --repo keeps its hint and asks for it, with no fix", async () => {
		const renderer = {
			render: async () => {
				throw new Error("not called");
			},
		};

		const [fixed] = await withFixes([FOREIGN_KEY], renderer, undefined);

		expect(fixed?.fix).toBeUndefined();
		expect(fixed?.hint).toContain("--repo");
	});

	test("a table the repo does not define keeps the finding with the reason, no fix", async () => {
		const renderer = {
			render: async () => {
				throw new UsageError("no pgTable for public.orders in /repo/schema.ts");
			},
		};

		const [fixed] = await withFixes([FOREIGN_KEY], renderer, TARGET);

		expect(fixed?.fix).toBeUndefined();
		expect(fixed?.hint).toContain("no pgTable for public.orders");
	});
});
