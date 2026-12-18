/**
 * Tool names of Claude Code and OpenCode that a harness neutral prompt must not name: the prompt
 * speaks of capabilities (read files, run a shell command) and each adapter adds what its harness
 * calls them. An entry ending in a letter matches a whole word, case sensitive ("Read" but not
 * "Reading"); an entry ending in `_` or `.` matches as a prefix (`mcp__context7`).
 */
export const HARNESS_TOOL_DENYLIST: readonly string[] = [
	"Read",
	"Edit",
	"MultiEdit",
	"Write",
	"NotebookEdit",
	"Bash",
	"Grep",
	"Glob",
	"Task",
	"TaskStop",
	"Agent",
	"SendMessage",
	"WebFetch",
	"WebSearch",
	"TodoWrite",
	"ToolSearch",
	"mcp__",
	"webfetch",
	"websearch",
	"todowrite",
	"execute",
	"tools.",
	"context7_",
	"claude-in-chrome",
	"chrome-devtools",
];

function entryPattern(entry: string): RegExp {
	const escaped = entry.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const end = /\w$/.test(entry) && !entry.endsWith("_") ? "(?![\\w-])" : "";

	return new RegExp(`(?<![\\w.-])${escaped}${end}`);
}

/**
 * Entries of `HARNESS_TOOL_DENYLIST` found in a text, each once, in the list order; `[]` when
 * the text is harness neutral.
 */
export function findHarnessToolNames(text: string): string[] {
	return HARNESS_TOOL_DENYLIST.filter((entry) => entryPattern(entry).test(text));
}
