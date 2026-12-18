import { describe, expect, test } from "bun:test";
import { main } from "../main.ts";

describe("khazad rules", () => {
	test("an unknown rule id exits 2 and lists the valid ones", async () => {
		const written: string[] = [];
		const write = process.stderr.write.bind(process.stderr);

		process.stderr.write = (chunk: string | Uint8Array) => !!written.push(String(chunk));

		const code = await main(["rules", "no_such_rule"]).finally(() => {
			process.stderr.write = write;
		});

		expect(code).toBe(2);
		expect(written.join("")).toContain("sort_spills_to_disk");
	});
});
