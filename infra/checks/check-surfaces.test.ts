import { describe, expect, test } from "bun:test";
import { type CliCommand, htmlAsMarkdown, type Surfaces, surfaceProblems, type ToolSurface } from "./check-surfaces.ts";

const explain: CliCommand = {
	name: "explain",
	usage: "explain [query_id] [--params JSON]",
	help: "",
	options: { params: {}, file: {}, write: {} },
};
const init: CliCommand = { name: "init", usage: "init [--force]", help: "", options: { force: {} } };
const tool: ToolSurface = {
	name: "explain",
	command: "explain",
	options: ["params", "write"],
	positionals: ["query_id"],
};

function surfaces(change: Partial<Surfaces> = {}): Surfaces {
	return {
		commands: [explain, init],
		globalOptions: ["url"],
		tools: [tool],
		exclusions: {
			commands: { init: "writes a file" },
			options: { file: "a path" },
			globalOptions: { url: "the user's choice" },
		},
		docs: [
			{ path: "README.md", text: "| `explain` | Measure |\n| `init` | Scaffold |\n" },
			{ path: "docs/mcp.md", text: "| `explain` | Measure |\n\nRuns stop after 3 minutes.\n" },
		],
		runMinutes: 3,
		...change,
	};
}

function withDoc(text: string): Surfaces {
	const base = surfaces();

	return { ...base, docs: [...base.docs, { path: "docs/x.md", text }] };
}

describe("surfaceProblems", () => {
	test("passes when every command and option is exposed or left out for a reason", () => {
		expect(surfaceProblems(surfaces())).toEqual([]);
	});

	test("a command that is neither a tool nor left out", () => {
		const problems = surfaceProblems(surfaces({ exclusions: { ...surfaces().exclusions, commands: {} } }));

		expect(problems).toEqual([
			"MCP: command `init` is not a tool: add it to apps/mcp/src/tools.ts, or leave it out with a reason in infra/checks/surface-exclusions.ts",
		]);
	});

	test("an option of an exposed command that is neither an input nor left out", () => {
		const commands = [{ ...explain, options: { ...explain.options, generic: {} } }, init];

		expect(surfaceProblems(surfaces({ commands }))).toEqual([
			"MCP: option `--generic` of `explain` is no input of the tool `explain`: add it to apps/mcp/src/tools.ts, or leave it out with a reason in infra/checks/surface-exclusions.ts",
		]);
	});

	test("a global option that is not left out", () => {
		expect(surfaceProblems(surfaces({ globalOptions: ["url", "quiet"] }))).toEqual([
			expect.stringContaining("global option `--quiet`"),
		]);
	});

	test("a time limit quoted by the MCP page or khazad mcp --help that the server does not apply", () => {
		const mcp: CliCommand = { name: "mcp", usage: "mcp", help: "stopped after 5 minutes", options: {} };
		const base = surfaces({ commands: [explain, init, mcp], runMinutes: 4 });
		const problems = surfaceProblems(base).filter((problem) => problem.includes("minutes"));

		expect(problems).toEqual([
			"khazad mcp --help: must say that a run stops after 4 minutes, the limit of the MCP server",
			"docs/mcp.md: must say that a run stops after 4 minutes, the limit of the MCP server",
		]);
	});

	test("a tool whose command or option is gone from the CLI", () => {
		const gone = { name: "old", command: "old", options: [], positionals: [] };
		const stale = { ...tool, options: [...tool.options, "depth"], positionals: ["plan_id"] };
		const docs = [
			{ path: "README.md", text: "| `explain` | x |\n| `init` | x |\n" },
			{ path: "docs/mcp.md", text: "| `explain` | x |\n| `old` | x |\n\nRuns stop after 3 minutes.\n" },
		];

		expect(surfaceProblems(surfaces({ tools: [stale, gone], docs }))).toEqual([
			"apps/mcp/src/tools.ts: tool `explain` builds `--depth`, which `khazad explain` does not have",
			"apps/mcp/src/tools.ts: tool `explain` builds `plan_id`, which `khazad explain` does not have",
			"apps/mcp/src/tools.ts: tool `old` runs `khazad old`, which does not exist",
		]);
	});

	test("an exclusion of a command or option that no longer exists, or that a tool now covers", () => {
		const exclusions = {
			commands: { init: "writes a file", gone: "x", explain: "x" },
			options: { file: "a path", old: "x", params: "x" },
			globalOptions: { url: "the user's choice", past: "x" },
		};

		expect(surfaceProblems(surfaces({ exclusions }))).toEqual(
			["command `gone`", "command `explain`", "option `--old`", "option `--params`", "global option `--past`"].map(
				(what) => `infra/checks/surface-exclusions.ts: ${what} is left out for nothing: remove the line`,
			),
		);
	});

	test("an exclusion without a reason", () => {
		const exclusions = { ...surfaces().exclusions, commands: { init: " " } };

		expect(surfaceProblems(surfaces({ exclusions }))).toEqual([expect.stringContaining("needs a reason")]);
	});

	test("a command missing from the README table, a tool missing from or stale in the MCP page", () => {
		const docs = [
			{ path: "README.md", text: "| `explain` | x |\n" },
			{ path: "docs/mcp.md", text: "| `audit` | x |\n\nRuns stop after 3 minutes.\n" },
		];

		expect(surfaceProblems(surfaces({ docs }))).toEqual([
			"README.md: command `init` has no row in the commands table",
			"docs/mcp.md: tool `explain` has no row in the tools table",
			"docs/mcp.md: the tools table lists `audit`, which is not a tool",
		]);
	});

	test.each([
		["a code span", "Run `khazad explain --depth 3` first.", 1],
		["a bare command name in a code span", "- `explain --depth`: the depth", 1],
		["a continued shell line", "```sh\nnpx khazad@latest explain \\\n  --depth 3\n```", 2],
		["a prompt line after other words", "```\n$ cd x && khazad explain --depth 3 | jq\n```", 2],
	])("an option the CLI does not have, quoted in %s", (_where, text, line) => {
		expect(surfaceProblems(withDoc(text))).toEqual([
			`docs/x.md:${line}: quotes \`khazad explain --depth\`, which does not exist`,
		]);
	});

	test("a command the CLI does not have", () => {
		expect(surfaceProblems(withDoc("```sh\nkhazad explode -e 1\n```"))).toEqual([
			"docs/x.md:2: quotes `khazad explode`, which does not exist",
		]);
	});

	test.each([
		["khazad in a sentence", "khazad measures --depth of things, `khazad` never commits."],
		["the options of another program in the pipe", "`khazad explain --params '[1]' | jq --raw-output .`"],
		["a global option", "`khazad explain --url postgres://localhost/app`"],
		["a message about a version", "`khazad@x.y.z could not be installed from npm`"],
		["a placeholder version with nothing after it", "`bunx khazad@<plugin version>`"],
		["output printed by khazad", "```text\nkhazad explain: no such table\n```"],
	])("accepts %s", (_what, text) => {
		expect(surfaceProblems(withDoc(text))).toEqual([]);
	});

	test("a command quoted in the HTML of the site's landing page", () => {
		const landing = "return `<p>Run <code>khazad explain --depth 3</code>, not `;\n<li><code>khazad init</code></li>`;";

		expect(surfaceProblems(withDoc(htmlAsMarkdown(landing)))).toEqual([
			"docs/x.md:1: quotes `khazad explain --depth`, which does not exist",
		]);
	});
});
