import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const GENERATED = "tools/agents/generated";
const PLUGIN_DIR = ".claude-plugin";

const SHIM = "bin/khazad";
const MCP_PLUGIN = `plugins/khazad-mcp/${PLUGIN_DIR}/plugin.json`;
const MCP_RELEASE = /"khazad@([^"]+)"/;
const SHIM_RELEASE = /^release=(\S+) # x-release-please-version$/m;

interface Plugin {
	name: string;
	version: string;
	agents: string[];
	commands: string[];
}

interface Marketplace {
	plugins: { name: string; source: string }[];
}

/**
 * Problems of the Claude Code plugin manifests under `root/.claude-plugin/`: `[]` when the
 * `agents` and `commands` paths of `plugin.json` exist and are exactly the generated Claude Code
 * adapters of `tools/agents/generated/`, its `version` and the npm releases `bin/khazad` and the MCP plugin
 * run are the version of the root `package.json` (so no plugin calls another khazad, such as the one a project
 * holds in `node_modules`, which an unpinned `bunx khazad` prefers), and the `marketplace.json` entry points at this plugin at
 * the repository root, every other entry at a folder holding a plugin of its name. `check:agents` fails on any entry.
 */
export function pluginProblems(root: string): string[] {
	const plugin = readManifest(join(root, PLUGIN_DIR, "plugin.json"), isPlugin);
	const marketplace = readManifest(join(root, PLUGIN_DIR, "marketplace.json"), isMarketplace);

	if (typeof plugin === "string") return [plugin];

	if (typeof marketplace === "string") return [marketplace];

	return [
		...pathProblems(root, plugin.agents, `${GENERATED}/claude`),
		...pathProblems(root, plugin.commands, `${GENERATED}/commands/claude`),
		...entryProblems(plugin.name, marketplace),
		...sourceProblems(root, marketplace),
		...versionProblems(root, plugin.version),
	];
}

function entryProblems(name: string, marketplace: Marketplace): string[] {
	const entry = marketplace.plugins.find((candidate) => candidate.name === name);

	if (!entry) return [`${PLUGIN_DIR}/marketplace.json: no plugin entry named "${name}" (plugin.json name)`];

	if (entry.source !== "./") return [`${PLUGIN_DIR}/marketplace.json: source of "${name}" must be "./"`];

	return [];
}

function sourceProblems(root: string, marketplace: Marketplace): string[] {
	return marketplace.plugins.flatMap(({ name, source }) => {
		const manifest = readManifest(join(root, source, PLUGIN_DIR, "plugin.json"), isNamed);

		if (typeof manifest === "string") return [`${PLUGIN_DIR}/marketplace.json: "${name}": ${manifest}`];

		if (manifest.name !== name)
			return [`${PLUGIN_DIR}/marketplace.json: "${name}" points at the plugin "${manifest.name}" (${source})`];

		return [];
	});
}

function versionProblems(root: string, pluginVersion: string): string[] {
	const expected = readManifest(join(root, "package.json"), isVersioned);

	if (typeof expected === "string") return [expected];

	const found = {
		[`${PLUGIN_DIR}/plugin.json`]: pluginVersion,
		[SHIM]: pinnedRelease(join(root, SHIM), SHIM_RELEASE),
		[MCP_PLUGIN]: pinnedRelease(join(root, MCP_PLUGIN), MCP_RELEASE),
	};

	return Object.entries(found)
		.filter(([, version]) => version !== expected.version)
		.map(([path, version]) => `${path}: version ${version ?? "not found"}, package.json has ${expected.version}`);
}

function pinnedRelease(path: string, pattern: RegExp): string | undefined {
	return existsSync(path) ? pattern.exec(readFileSync(path, "utf8"))?.[1] : undefined;
}

function pathProblems(root: string, listed: string[], generatedDir: string): string[] {
	const missing = listed
		.filter((path) => !existsSync(join(root, path)))
		.map((path) => `${PLUGIN_DIR}/plugin.json: path not found: ${path}`);
	const unlisted = generatedFiles(root, generatedDir)
		.filter((path) => !listed.includes(path))
		.map((path) => `${PLUGIN_DIR}/plugin.json: ${path} is generated but not listed`);
	const stray = listed
		.filter((path) => !path.startsWith(`./${generatedDir}/`))
		.map((path) => `${PLUGIN_DIR}/plugin.json: ${path} is not a generated file of ${generatedDir}`);

	return [...missing, ...unlisted, ...stray];
}

function generatedFiles(root: string, generatedDir: string): string[] {
	const dir = join(root, generatedDir);

	if (!existsSync(dir)) return [];

	return readdirSync(dir, { withFileTypes: true })
		.filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
		.map((entry) => `./${generatedDir}/${entry.name}`)
		.sort();
}

function readManifest<T>(path: string, guard: (value: unknown) => value is T): T | string {
	if (!existsSync(path)) return `${path}: not found`;

	try {
		const value: unknown = JSON.parse(readFileSync(path, "utf8"));

		return guard(value) ? value : `${path}: unexpected shape`;
	} catch (error) {
		return `${path}: ${error instanceof Error ? error.message : String(error)}`;
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function isStringArray(value: unknown): value is string[] {
	return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isVersioned(value: unknown): value is Record<string, unknown> & { version: string } {
	return isRecord(value) && typeof value.version === "string";
}

function isNamed(value: unknown): value is Record<string, unknown> & { name: string } {
	return isRecord(value) && typeof value.name === "string";
}

function isPlugin(value: unknown): value is Plugin {
	return isVersioned(value) && isNamed(value) && isStringArray(value.agents) && isStringArray(value.commands);
}

function isMarketplace(value: unknown): value is Marketplace {
	return (
		isRecord(value) &&
		Array.isArray(value.plugins) &&
		value.plugins.every(
			(entry) => isRecord(entry) && typeof entry.name === "string" && typeof entry.source === "string",
		)
	);
}
