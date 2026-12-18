import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { isAbsolute } from "node:path";
import { DEFECTS, EVAL_SCHEMA, EVAL_SEED } from "./defects.ts";

describe("defects manifest", () => {
	test("every fixture a defect names exists, so a renamed file fails here and not in the eval run", () => {
		const paths = [EVAL_SCHEMA, EVAL_SEED, ...DEFECTS.flatMap((defect) => defect.args.filter(isAbsolute))];
		const missing = paths.filter((path) => !existsSync(path));

		expect(missing).toEqual([]);
	});

	test("ids are unique and every defect asserts something", () => {
		const ids = DEFECTS.map((defect) => defect.id);
		const silent = DEFECTS.filter((defect) => Object.keys(defect.expect).length === 0).map((defect) => defect.id);

		expect(new Set(ids).size).toBe(ids.length);
		expect(silent).toEqual([]);
	});
});
