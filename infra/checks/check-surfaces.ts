import { readFileSync } from "node:fs";
import { join } from "node:path";
import { COMMANDS } from "../../apps/cli/src/cli.container.ts";
import { GLOBAL_OPTIONS } from "../../apps/cli/src/main.ts";
import { RUN_TIMEOUT_MINUTES } from "../../apps/mcp/src/khazad-process.ts";
import { TOOLS, type ToolSpec } from "../../apps/mcp/src/tools.ts";
import { UNCHECKED_DOCS } from "./check-docs-count.ts";
import { failOnProblems } from "./fail-on-problems.ts";
import { EXCLUSIONS, type Exclusions } from "./surface-exclusions.ts";
import { type Doc, trackedDocs } from "./tracked-files.ts";

/** A CLI command as the registry of `apps/cli` holds it. */
export interface CliCommand {
	name: string;
	usage: string;
	help: string;
	options: Readonly<Record<string, unknown>>;
}

/** An MCP tool as the CLI sees it: the command it runs and every argument it can build. */
export interface ToolSurface {
	name: string;
	command: string;
	options: readonly string[];
	positionals: readonly string[];
}

/** Everything that must agree: the CLI, the MCP tools, what they leave out and the docs that quote them. */
export interface Surfaces {
	commands: readonly CliCommand[];
	globalOptions: readonly string[];
	tools: readonly ToolSurface[];
	exclusions: Exclusions;
	docs: readonly Doc[];
	runMinutes: number;
}

const TOOLS_FILE = "apps/mcp/src/tools.ts";
const EXCLUSIONS_FILE = "infra/checks/surface-exclusions.ts";
const README = "README.md";
const MCP_PAGE = "docs/mcp.md";
const LANDING = "infra/site/home.ts";
const FIX = `add it to ${TOOLS_FILE}, or leave it out with a reason in ${EXCLUSIONS_FILE}`;

/** Docs with no command to check on top of `UNCHECKED_DOCS`: copies of a checked source and test data. */
const COPIES = /\/generated\/|__TESTS__|^fixtures\//;

/**
 * Every place where the CLI, the MCP server and the docs disagree, as messages naming the file to edit; `[]` when
 * they agree. The docs site needs no rule of its own: its CLI page is the `--help` of the same registry, its
 * guide the README, its landing page is read here, and `docs:build` fails on a missing page.
 */
export function surfaceProblems(surfaces: Surfaces): string[] {
	return [
		...missingTools(surfaces),
		...missingInputs(surfaces),
		...missingGlobalOptions(surfaces),
		...staleTools(surfaces),
		...staleExclusions(surfaces),
		...emptyReasons(surfaces),
		...tableProblems(surfaces),
		...quoteProblems(surfaces),
		...timeLimitProblems(surfaces),
	];
}

function missingTools({ commands, tools, exclusions }: Surfaces): string[] {
	return commands
		.filter(({ name }) => !exposes(tools, name) && !(name in exclusions.commands))
		.map(({ name }) => `MCP: command \`${name}\` is not a tool: ${FIX}`);
}

function missingInputs({ commands, tools, exclusions }: Surfaces): string[] {
	return openOptions(commands, tools)
		.filter(({ command, option }) => !isExcluded(exclusions, command, option))
		.map(
			({ command, option, tool }) =>
				`MCP: option \`--${option}\` of \`${command}\` is no input of the tool \`${tool}\`: ${FIX}`,
		);
}

function missingGlobalOptions({ globalOptions, exclusions }: Surfaces): string[] {
	return globalOptions
		.filter((option) => !(option in exclusions.globalOptions))
		.map((option) => `MCP: global option \`--${option}\` is not left out: give its reason in ${EXCLUSIONS_FILE}`);
}

function staleTools({ commands, tools }: Surfaces): string[] {
	return tools.flatMap((tool) => {
		const command = commandOf(commands, tool);

		if (!command) return [`${TOOLS_FILE}: tool \`${tool.name}\` runs \`khazad ${tool.command}\`, which does not exist`];

		const built = [
			...tool.options.filter((option) => !(option in command.options)).map((option) => `--${option}`),
			...tool.positionals.filter((positional) => !command.usage.includes(`[${positional}]`)),
		];

		return built.map(
			(argument) =>
				`${TOOLS_FILE}: tool \`${tool.name}\` builds \`${argument}\`, which \`khazad ${command.name}\` does not have`,
		);
	});
}

function staleExclusions({ commands, globalOptions, tools, exclusions }: Surfaces): string[] {
	const leftOut = commands.filter(({ name }) => !exposes(tools, name)).map(({ name }) => name);
	const open = openOptions(commands, tools).flatMap(({ command, option }) => [option, `${command} --${option}`]);
	const stale = [
		...unused(exclusions.commands, leftOut).map((name) => `command \`${name}\``),
		...unused(exclusions.options, open).map((key) => `option \`${key.includes(" ") ? key : `--${key}`}\``),
		...unused(exclusions.globalOptions, globalOptions).map((option) => `global option \`--${option}\``),
	];

	return stale.map((what) => `${EXCLUSIONS_FILE}: ${what} is left out for nothing: remove the line`);
}

function emptyReasons({ exclusions }: Surfaces): string[] {
	return Object.values(exclusions)
		.flatMap((reasons) => Object.entries(reasons))
		.filter(([, reason]) => String(reason).trim() === "")
		.map(([name]) => `${EXCLUSIONS_FILE}: \`${name}\` needs a reason`);
}

function tableProblems({ commands, tools, docs }: Surfaces): string[] {
	const commandRows = tableNames(docs, README);
	const toolRows = tableNames(docs, MCP_PAGE);
	const toolNames = tools.map(({ name }) => name);

	return [
		...commands
			.filter(({ name }) => !commandRows.includes(name))
			.map(({ name }) => `${README}: command \`${name}\` has no row in the commands table`),
		...toolNames
			.filter((name) => !toolRows.includes(name))
			.map((name) => `${MCP_PAGE}: tool \`${name}\` has no row in the tools table`),
		...toolRows
			.filter((name) => !toolNames.includes(name))
			.map((name) => `${MCP_PAGE}: the tools table lists \`${name}\`, which is not a tool`),
	];
}

function quoteProblems({ commands, globalOptions, docs }: Surfaces): string[] {
	return docs.flatMap(({ path, text }) =>
		codeIn(text).flatMap(({ line, code, span }) =>
			invocationsIn(code, span, commands).flatMap(({ name, args }) =>
				unknownParts(name, args, commands, globalOptions).map(
					(quoted) => `${path}:${line}: quotes \`khazad ${quoted}\`, which does not exist`,
				),
			),
		),
	);
}

const TIME_LIMIT = /stop(?:ped)? after (\d+) minutes/;

/** `khazad mcp --help` and the MCP page quote the time limit of a run: the CLI cannot import it from `apps/mcp`. */
function timeLimitProblems({ commands, docs, runMinutes }: Surfaces): string[] {
	const places = [
		{ where: "khazad mcp --help", text: commands.find(({ name }) => name === "mcp")?.help },
		{ where: MCP_PAGE, text: docs.find(({ path }) => path === MCP_PAGE)?.text },
	];

	return places
		.filter(({ text }) => text !== undefined && TIME_LIMIT.exec(text)?.[1] !== String(runMinutes))
		.map(({ where }) => `${where}: must say that a run stops after ${runMinutes} minutes, the limit of the MCP server`);
}

interface OpenOption {
	command: string;
	option: string;
	tool: string;
}

/** The options of the exposed commands that no tool input feeds. */
function openOptions(commands: readonly CliCommand[], tools: readonly ToolSurface[]): OpenOption[] {
	return tools.flatMap((tool) => {
		const command = commandOf(commands, tool);

		return Object.keys(command?.options ?? {})
			.filter((option) => !tool.options.includes(option))
			.map((option) => ({ command: command?.name ?? "", option, tool: tool.name }));
	});
}

function commandOf(commands: readonly CliCommand[], { command }: ToolSurface): CliCommand | undefined {
	return commands.find(({ usage }) => usage === command || usage.startsWith(`${command} `));
}

function exposes(tools: readonly ToolSurface[], name: string): boolean {
	return tools.some(({ command }) => command.split(" ")[0] === name);
}

function isExcluded({ options }: Exclusions, command: string, option: string): boolean {
	return option in options || `${command} --${option}` in options;
}

function unused(reasons: Readonly<Record<string, string>>, used: readonly string[]): string[] {
	return Object.keys(reasons).filter((name) => !used.includes(name));
}

const FIRST_CELL = /^\|\s*`([a-z][a-z-]*)(?:\s[a-z]+)?`\s*\|/gm;

function tableNames(docs: readonly Doc[], path: string): string[] {
	const text = docs.find((doc) => doc.path === path)?.text ?? "";

	return [...text.matchAll(FIRST_CELL)].map(([, name = ""]) => name);
}

interface Code {
	line: number;
	code: string;
	span: boolean;
}

/** The code of a markdown text: fenced lines (a line ending with a backslash joined to the next) and code spans. */
function codeIn(markdown: string): Code[] {
	const found: Code[] = [];
	let fenced = false;
	let continued = false;

	for (const [index, text] of markdown.split("\n").entries()) {
		if (/^\s*```/.test(text)) {
			fenced = !fenced;
			continued = false;
			continue;
		}

		const line = index + 1;
		const last = found.at(-1);

		if (!fenced) found.push(...[...text.matchAll(/`([^`]+)`/g)].map(([, code = ""]) => ({ line, code, span: true })));
		else if (continued && last) last.code += ` ${withoutContinuation(text)}`;
		else found.push({ line, code: withoutContinuation(text), span: false });

		continued = fenced && text.endsWith("\\");
	}

	return found;
}

function withoutContinuation(text: string): string {
	return text.replace(/\\$/, "");
}

interface Quoted {
	name: string;
	args: string;
}

/**
 * `khazad <name>` where a shell would run it: first on the line, after a prompt, a runner, `--` or an operator. Only
 * a runner takes a version (`khazad@latest`, `khazad@<version>`).
 */
const INVOCATION =
	/(?:(?:^|\$ |run: |&& |\|\| ?|; |-- )khazad|(?:npx|bunx|dlx)(?: --?[a-z-]+)* khazad(?:@(?:<[^>]+>|[^\s<]\S*))?) ([a-z][a-z-]*)(?![\w:'-])(.*)/;

function invocationsIn(code: string, span: boolean, commands: readonly CliCommand[]): Quoted[] {
	return withoutQuotedText(code)
		.split(/\s(?:&&|\|\|?|;|#|>)\s/)
		.flatMap((part, index) => {
			const text = part.trim();
			const [, name, args = ""] = INVOCATION.exec(text) ?? [];

			if (name) return [{ name, args }];

			const [first = ""] = text.split(" ");
			const isBareCommand = span && index === 0 && commands.some((command) => command.name === first);

			return isBareCommand ? [{ name: first, args: text.slice(first.length) }] : [];
		});
}

function withoutQuotedText(code: string): string {
	return code.replace(/'[^']*'|"[^"]*"/g, '""');
}

function unknownParts(
	name: string,
	args: string,
	commands: readonly CliCommand[],
	globalOptions: readonly string[],
): string[] {
	const command = commands.find((candidate) => candidate.name === name);

	if (!command) return [name];

	return [...args.matchAll(/(?<![\w-])--([a-z][a-z-]*)/g)]
		.map(([, option = ""]) => option)
		.filter((option) => !(option in command.options) && !globalOptions.includes(option))
		.map((option) => `${name} --${option}`);
}

/** The `<code>` snippets of a page written as HTML in a TS file, as markdown code spans on the same lines. */
export function htmlAsMarkdown(source: string): string {
	return source.replaceAll("`", " ").replace(/<\/?code>/g, "`");
}

/**
 * The surfaces of the checkout at `root`, read from the CLI registry, the MCP tool list, the tracked markdown and the
 * landing page of the site.
 */
function realSurfaces(root: string): Surfaces {
	return {
		commands: COMMANDS,
		globalOptions: Object.keys(GLOBAL_OPTIONS),
		tools: TOOLS.map(toolSurface),
		exclusions: EXCLUSIONS,
		docs: [
			...trackedDocs(root, (path) => !UNCHECKED_DOCS.test(path) && !COPIES.test(path)),
			{ path: LANDING, text: htmlAsMarkdown(readFileSync(join(root, LANDING), "utf8")) },
		],
		runMinutes: RUN_TIMEOUT_MINUTES,
	};
}

function toolSurface({ name, command, inputs, write }: ToolSpec): ToolSurface {
	const feeds = Object.values(inputs).map((input) => input.feeds);
	const options = feeds.flatMap((target) => ("option" in target ? [target.option] : []));

	return {
		name,
		command: command.join(" "),
		options: write === "with --allow-writes" ? [...options, "write"] : options,
		positionals: feeds.flatMap((target) => ("positional" in target ? [target.positional] : [])),
	};
}

if (import.meta.main) {
	const problems = surfaceProblems(realSurfaces(join(import.meta.dir, "..", "..")));

	failOnProblems("check:surfaces", problems, "gaps between the CLI, the MCP server and the docs");
	process.stdout.write("check:surfaces: the CLI, the MCP server and the docs agree\n");
}
