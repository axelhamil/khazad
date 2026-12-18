import { describe, expect, test } from "bun:test";
import { CHANGE_KINDS, LOCK_MODES, LOCK_TABLE, lockEntry, PG_VERSIONS } from "../domain/lock-table.ts";

const UNTRACED = ["create_table", "create_index_concurrently", "add_column_virtual_generated"];
const BLOCKS_WRITES = LOCK_MODES.slice(LOCK_MODES.indexOf("ShareLock"));

describe("lock table", () => {
	test("a change is flagged exactly when it reads the table under a lock that blocks writes", () => {
		for (const entry of LOCK_TABLE)
			expect([entry.kind, entry.rule !== undefined]).toEqual([
				entry.kind,
				entry.scan && BLOCKS_WRITES.includes(entry.lock),
			]);
	});

	test("every kind khazad classifies has an entry from the oldest supported major", () => {
		const missing = CHANGE_KINDS.filter((kind) => !UNTRACED.includes(kind) && !lockEntry(kind, PG_VERSIONS.oldest));

		expect(missing).toEqual([]);
	});
});
