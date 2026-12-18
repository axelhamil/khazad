import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { parseEnvelope } from "@packages/contract/envelope";
import { runCommand } from "../main.ts";
import { reportCommand } from "./commands.ts";

const FIXTURES = join(import.meta.dir, "..", "..", "..", "..", "packages", "contract", "fixtures");
const RUN = join(FIXTURES, "investigate-run.json");

describe("khazad report", () => {
	test("renders the markdown report of a saved run without a database", async () => {
		const text = await runCommand(reportCommand, [RUN], FIXTURES);

		expect(text).toContain("# khazad report: investigate");
	});

	test("--format pr-comment starts with the upsert marker", async () => {
		const text = await runCommand(reportCommand, [RUN, "--format", "pr-comment"], FIXTURES);

		expect(text.startsWith("<!-- khazad-report -->")).toBe(true);
	});

	test("--json is a report envelope that validates against the contract", async () => {
		const printed = await runCommand(reportCommand, [RUN, "--json"], FIXTURES);
		const envelope = parseEnvelope(JSON.parse(printed));

		expect(envelope.command).toBe("report");
		expect(envelope.connection).toBeUndefined();
	});

	test("a missing file, a bad format and no argument are usage errors", async () => {
		await expect(runCommand(reportCommand, ["nope.json"], FIXTURES)).rejects.toThrow("run file not found");
		await expect(runCommand(reportCommand, [RUN, "--format", "pdf"], FIXTURES)).rejects.toThrow("--format must be");
		await expect(runCommand(reportCommand, [], FIXTURES)).rejects.toThrow("usage: khazad report");
	});
});
