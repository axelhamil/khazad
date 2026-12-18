import { describe, expect, test } from "bun:test";
import { blocksWrites, CHANGE_KINDS, LOCK_TABLE, lockEntry, PG_VERSIONS } from "../domain/lock-table.ts";

const UNTRACED = ["create_table", "create_index_concurrently", "add_column_virtual_generated"];

describe("lock table", () => {
	test("a change is flagged exactly when it reads the table under a lock that blocks writes", () => {
		for (const entry of LOCK_TABLE)
			expect([entry.kind, entry.rule !== undefined]).toEqual([entry.kind, entry.scan && blocksWrites(entry.lock)]);
	});

	test("every kind khazad classifies has an entry from the oldest supported major", () => {
		const missing = CHANGE_KINDS.filter((kind) => !UNTRACED.includes(kind) && !lockEntry(kind, PG_VERSIONS.oldest));

		expect(missing).toEqual([]);
	});

	test("an entry applies only from its first major", () => {
		expect(lockEntry("add_column_virtual_generated", 17)).toBeUndefined();
		expect(lockEntry("add_column_virtual_generated", 18)?.rewrite).toBe(false);
	});
});
