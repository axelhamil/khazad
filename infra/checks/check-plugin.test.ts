import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pluginProblems } from "./check-plugin.ts";

const REPO = join(import.meta.dir, "..", "..");

let root = "";

beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), "khazad-plugin-"));
	await cp(join(REPO, ".claude-plugin"), join(root, ".claude-plugin"), { recursive: true });
	await cp(join(REPO, "bin"), join(root, "bin"), { recursive: true });
	await cp(join(REPO, "plugins"), join(root, "plugins"), { recursive: true });
	await cp(join(REPO, "package.json"), join(root, "package.json"));
	await cp(join(REPO, "tools", "agents", "generated"), join(root, "tools", "agents", "generated"), {
		recursive: true,
	});
});

afterEach(async () => {
	await rm(root, { recursive: true, force: true });
});

async function editManifest(file: string, edit: (manifest: Record<string, unknown>) => void): Promise<void> {
	const path = join(root, ".claude-plugin", file);
	const manifest = JSON.parse(await readFile(path, "utf8"));

	edit(manifest);
	await writeFile(path, JSON.stringify(manifest));
}

describe("pluginProblems", () => {
	test("reports a manifest path that does not exist", async () => {
		await editManifest("plugin.json", (manifest) => {
			manifest.agents = ["./tools/agents/generated/claude/missing.md"];
		});

		const problems = pluginProblems(root);

		expect(problems.some((problem) => problem.includes("missing.md") && problem.includes("not found"))).toBe(true);
	});

	test("reports a generated command the manifest does not list", async () => {
		await editManifest("plugin.json", (manifest) => {
			manifest.commands = ["./tools/agents/generated/commands/claude/khazad-audit.md"];
		});

		const problems = pluginProblems(root);

		expect(problems.some((problem) => problem.includes("khazad-pr.md") && problem.includes("not listed"))).toBe(true);
	});

	test("reports a plugin or a shim left behind by a release", async () => {
		await writeFile(join(root, "package.json"), JSON.stringify({ version: "9.9.9" }));

		const problems = pluginProblems(root);

		expect(problems).toHaveLength(3);
		expect(problems[0]).toContain(".claude-plugin/plugin.json: version");
		expect(problems[1]).toContain("bin/khazad: version");
		expect(problems[2]).toContain("plugins/khazad-mcp/.claude-plugin/plugin.json: version");
	});

	test("reports an MCP plugin that runs whatever khazad bunx finds first", async () => {
		const path = join(root, "plugins", "khazad-mcp", ".claude-plugin", "plugin.json");

		await writeFile(path, (await readFile(path, "utf8")).replace(/khazad@[\d.]+/, "khazad"));

		expect(pluginProblems(root)).toEqual([
			expect.stringContaining("khazad-mcp/.claude-plugin/plugin.json: version not found"),
		]);
	});

	test("release-please bumps the khazad the MCP plugin runs", async () => {
		const config = JSON.parse(await readFile(join(REPO, "release-please-config.json"), "utf8"));
		const manifest = JSON.parse(
			await readFile(join(REPO, "plugins", "khazad-mcp", ".claude-plugin", "plugin.json"), "utf8"),
		);

		expect(config.packages["."]["extra-files"]).toContainEqual({
			type: "json",
			path: "plugins/khazad-mcp/.claude-plugin/plugin.json",
			jsonpath: "$.mcpServers.khazad.args[0]",
		});
		expect(manifest.mcpServers.khazad.args[0]).toMatch(/^khazad@\d+\.\d+\.\d+$/);
	});

	test("reports a marketplace entry that does not match the plugin name", async () => {
		await editManifest("marketplace.json", (manifest) => {
			manifest.plugins = [{ name: "other", source: "./" }];
		});

		expect(pluginProblems(root).some((problem) => problem.includes("no plugin entry"))).toBe(true);
	});

	test("reports a marketplace entry whose source holds no plugin of that name", async () => {
		await rm(join(root, "plugins"), { recursive: true });

		const problems = pluginProblems(root);

		expect(problems[0]).toContain("khazad-mcp");
		expect(problems[0]).toContain("not found");
	});

	test("reports a missing manifest", async () => {
		await rm(join(root, ".claude-plugin", "plugin.json"));

		expect(pluginProblems(root).length).toBeGreaterThan(0);
	});
});
