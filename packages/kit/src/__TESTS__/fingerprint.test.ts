import { describe, expect, test } from "bun:test";
import { findingFingerprint, statementFingerprint, withFingerprints } from "../fingerprint.ts";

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

describe("withFingerprints", () => {
	const ROOT = { root: "/repo", cwd: "/repo" };
	const raw = (line: number, file = "src/a.ts", node = "sql.raw(sort)") => ({
		rule: "sql_raw_dynamic",
		node,
		location: { file, line },
	});
	const ids = (findings: Parameters<typeof withFingerprints>[0], paths = ROOT) =>
		withFingerprints(findings, paths).map(({ fingerprint }) => fingerprint);

	test("the line does not count, the rule, the file and the code do", () => {
		const [base = ""] = ids([raw(3)]);

		expect(base).toMatch(/^f1:[0-9a-f]{16}$/);
		expect(ids([raw(90)])).toEqual([base]);
		expect(ids([raw(3, "src/b.ts")])).not.toEqual([base]);
		expect(ids([raw(3, "src/a.ts", "sql.raw(dir)")])).not.toEqual([base]);
		expect(ids([{ ...raw(3), rule: "execute_dynamic_string" }])).not.toEqual([base]);
	});

	test("the same file gives the same id from any directory of the repository", () => {
		const fromPackage = ids([raw(3, "a.ts")], { root: "/repo", cwd: "/repo/src" });

		expect(fromPackage).toEqual(ids([raw(3)]));
		expect(ids([raw(3, "/repo/src/a.ts")])).toEqual(fromPackage);
	});

	test("a second copy of the same code in the file is another finding", () => {
		const [first = "", second = ""] = ids([raw(3), raw(40)]);

		expect(second).not.toBe(first);
		expect(ids([raw(3), raw(20), raw(40)]).slice(0, 2)).toEqual([first, second]);
	});

	test("a catalog object, with no file, is known by its name", () => {
		const grant = { rule: "public_table_grant", node: "public.users" };

		expect(ids([grant])).toEqual(ids([grant], { root: "/elsewhere", cwd: "/elsewhere" }));
		expect(ids([grant])).not.toEqual(ids([{ ...grant, node: "public.orders" }]));
	});
});
