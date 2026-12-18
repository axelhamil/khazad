/** What the MCP server leaves out, each with its reason; `check:surfaces` fails on a line that excludes nothing. */
export interface Exclusions {
	commands: Readonly<Record<string, string>>;
	options: Readonly<Record<string, string>>;
	globalOptions: Readonly<Record<string, string>>;
}

const SNIPPET = "a snippet is arbitrary code, which a prompt injected client must not run";
const WRITES_FILES = "writes files of the user's project or home";
const USER_DECIDES = "the user sets it on khazad mcp, never a tool input";

/**
 * Commands that are no tool, options of an exposed command that are no input (`option` for every command,
 * `command --option` for one) and global options no tool sets.
 */
export const EXCLUSIONS: Exclusions = {
	commands: {
		stats: "investigate gives the statistics of the tables a query reads",
		drizzle: SNIPPET,
		"drizzle-env": "facts to write a Drizzle snippet, which the server does not run",
		"drizzle-ddl": SNIPPET,
		prisma: SNIPPET,
		"prisma-env": "facts to write a Prisma snippet, which the server does not run",
		autopilot: "spawns agent CLIs and writes run files: an agent must not start it through a tool",
		report: "takes the path of a saved run",
		baseline: "accepting a finding is the user's decision",
		diff: "compares runs recorded in the project state, which the server does not record",
		seed: "prints a script to apply by hand",
		install: WRITES_FILES,
		agents: WRITES_FILES,
		mcp: "is the server itself",
		init: WRITES_FILES,
	},
	options: {
		file: "a tool input names no file: the query goes on stdin",
		setup: "a setup is a file of arbitrary SQL",
		"after-setup": "a setup is a file of arbitrary SQL",
		index: "the DDL goes through --index-file, out of the process list",
		analyze: "refreshes planner counters for good: the user decides",
		full: "a full plan does not fit a tool result",
		drizzle: SNIPPET,
		prisma: SNIPPET,
		schema: "goes with a snippet or an ORM rendering",
		run: SNIPPET,
		driver: SNIPPET,
		out: "writes a file",
		"investigate --repo": "goes with a Drizzle snippet",
		"investigate --generic": "investigate always measures the generic plan",
		"advise-index --repo": "renders the index with the repo's drizzle-kit, which runs its code",
		"advise-index --generic": "advise-index refuses it",
		"compare --generic": "verify checks the generic plan of a fix",
		"audit --repo": "renders the fixes with the repo's drizzle-kit, which runs its code",
		"audit --security": "the security tool covers it",
		"audit --app-role": "goes with --security",
		"audit --sensitive-columns": "goes with --security",
		"audit --tenant-column": "goes with --security",
		"security --path": "repo narrows the scan to a directory of the project",
		"security --migrations": "the config gives it, else <repo>/drizzle",
		"security --sensitive-columns": "the config gives it",
	},
	globalOptions: {
		url: USER_DECIDES,
		config: USER_DECIDES,
		timeout: USER_DECIDES,
		"lock-timeout": USER_DECIDES,
		json: "the server always passes it",
		sarif: "another output format",
		"fail-on": "an exit code, which a tool result does not have",
		record: "the config turns it on",
		help: "each tool describes itself",
	},
};
