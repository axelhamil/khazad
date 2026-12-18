import { describe, expect, test } from "bun:test";
import { parseEnvelope } from "@packages/contract/envelope";
import { RULE_IDS } from "@packages/contract/rule-ids";
import { main, runCommand } from "../main.ts";
import { rulesCommand } from "./commands.ts";

const CWD = import.meta.dir;

describe("khazad rules", () => {
	test("lists every rule id with its one line summary, without opening a database", async () => {
		const text = await runCommand(rulesCommand, [], CWD);
		const lines = text.trim().split("\n");

		expect(lines).toHaveLength(RULE_IDS.length);
		expect(lines[0]).toStartWith(`${RULE_IDS[0]}  `);
		expect(text).not.toContain("db:");
	});

	test("prints the fiche of one rule id", async () => {
		const text = await runCommand(rulesCommand, ["sort_spills_to_disk"], CWD);

		expect(text).toStartWith("# sort_spills_to_disk\n");
		expect(text).toContain("## Threshold");
	});

	test("--json carries the list, or the fiche, in the envelope", async () => {
		const list = parseEnvelope(JSON.parse(await runCommand(rulesCommand, ["--json"], CWD)));
		const one = parseEnvelope(JSON.parse(await runCommand(rulesCommand, ["sort_spills_to_disk", "--json"], CWD)));

		expect(list.command).toBe("rules");
		expect(list.connection).toBeUndefined();
		expect(JSON.stringify(list.result)).toContain('"id":"deep_offset"');
		expect(JSON.stringify(one.result)).toContain('"id":"sort_spills_to_disk"');
		expect(JSON.stringify(one.result)).toContain("## Threshold");
	});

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
