import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findDrift, writeGenerated } from "../sync.ts";

let agentsDir: string;

const SPEC = {
	name: "probe-reader",
	description: "Reads probes.",
	model: { tier: "sonnet", effort: "medium" },
	readOnlyCode: true,
	denied: ["edit"],
};

beforeEach(() => {
	agentsDir = mkdtempSync(join(tmpdir(), "khazad-agents-sync-"));
	mkdirSync(join(agentsDir, "probe-reader"));
	writeFileSync(join(agentsDir, "probe-reader/agent.json"), JSON.stringify(SPEC));
	writeFileSync(join(agentsDir, "probe-reader/prompt.md"), "You read probes.\n");
	mkdirSync(join(agentsDir, "commands/khazad-probe"), { recursive: true });
	writeFileSync(
		join(agentsDir, "commands/khazad-probe/command.json"),
		JSON.stringify({ name: "khazad-probe", description: "Probe.", readOnlyCode: true }),
	);
	writeFileSync(join(agentsDir, "commands/khazad-probe/prompt.md"), "Probe it.\n");
});

afterEach(async () => {
	await Bun.$`trash ${agentsDir}`.quiet().nothrow();
});

describe("check-agents", () => {
	test("missing generated files are reported, then --write makes the tree clean", () => {
		expect(findDrift(agentsDir).map(({ path, reason }) => `${reason} ${path}`)).toEqual([
			"missing claude/probe-reader.md",
			"missing codex/probe-reader.toml",
			"missing commands/claude/khazad-probe.md",
			"missing commands/codex/khazad-probe/SKILL.md",
			"missing commands/opencode/khazad-probe.md",
			"missing opencode/probe-reader.md",
		]);

		writeGenerated(agentsDir);

		expect(findDrift(agentsDir)).toEqual([]);
	});

	test("check-agents fails when a generated file was edited by hand", () => {
		writeGenerated(agentsDir);
		appendFileSync(join(agentsDir, "generated/claude/probe-reader.md"), "Hand edit.\n");

		expect(findDrift(agentsDir)).toEqual([{ path: "claude/probe-reader.md", reason: "edited" }]);
	});

	test("check-agents fails when a generated command differs from its source", () => {
		writeGenerated(agentsDir);
		appendFileSync(join(agentsDir, "generated/commands/codex/khazad-probe/SKILL.md"), "Tampered.\n");
		writeFileSync(join(agentsDir, "commands/khazad-probe/prompt.md"), "Probe it twice.\n");

		expect(findDrift(agentsDir).map(({ path, reason }) => `${reason} ${path}`)).toEqual([
			"edited commands/claude/khazad-probe.md",
			"edited commands/codex/khazad-probe/SKILL.md",
			"edited commands/opencode/khazad-probe.md",
		]);
	});

	test("a generated command file no source produces is reported stale", () => {
		writeGenerated(agentsDir);
		writeFileSync(join(agentsDir, "generated/commands/claude/gone.md"), "");

		expect(findDrift(agentsDir)).toEqual([{ path: "commands/claude/gone.md", reason: "stale" }]);
	});

	test("a generated file no source produces is reported stale", () => {
		writeGenerated(agentsDir);
		writeFileSync(join(agentsDir, "generated/codex/gone.toml"), "");

		expect(findDrift(agentsDir)).toEqual([{ path: "codex/gone.toml", reason: "stale" }]);
	});

	test("an agent.json the schema rejects fails with its path", () => {
		writeFileSync(join(agentsDir, "probe-reader/agent.json"), JSON.stringify({ ...SPEC, denied: ["network"] }));

		expect(() => findDrift(agentsDir)).toThrow(join(agentsDir, "probe-reader/agent.json"));
	});
});
