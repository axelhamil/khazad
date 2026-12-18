import { describe, expect, test } from "bun:test";
import { findingFingerprint, statementFingerprint } from "../fingerprint.ts";

describe("statementFingerprint", () => {
	test("ignores case, blanks, comments, literals and numbers", () => {
		const a = statementFingerprint("select * from orders where id = 42 and name = 'bob'");
		const b = statementFingerprint("SELECT *\n  FROM orders -- note\n WHERE id = 7 AND name = 'alice' ;");

		expect(a).toBe(b);
	});

	test("tells two different statements apart", () => {
		expect(statementFingerprint("SELECT * FROM orders WHERE id = $1")).not.toBe(
			statementFingerprint("SELECT * FROM orders WHERE user_id = $1"),
		);
	});

	test("is a versioned, fixed-length token", () => {
		expect(statementFingerprint("SELECT 1")).toMatch(/^s1:[0-9a-f]{16}$/);
	});
});

describe("findingFingerprint", () => {
	const statement = statementFingerprint("SELECT * FROM orders WHERE user_id = $1");

	test("is stable and depends on rule, statement and target", () => {
		const base = findingFingerprint("seq_scan_selective_filter", statement, "Seq Scan on orders");

		expect(base).toBe(findingFingerprint("seq_scan_selective_filter", statement, "Seq Scan on orders"));
		expect(base).not.toBe(findingFingerprint("estimate_off", statement, "Seq Scan on orders"));
		expect(base).not.toBe(findingFingerprint("seq_scan_selective_filter", statement, "Seq Scan on users"));
		expect(base).toMatch(/^f1:[0-9a-f]{16}$/);
	});
});
