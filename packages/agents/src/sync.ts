import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describeError } from "@packages/kit/errors";
import { AgentSpecSchema } from "./agent.schema.ts";
import { CommandSpecSchema } from "./command.schema.ts";
import { type GeneratedFile, generateAdapter, HARNESSES } from "./generate.ts";
import { generateCommandAdapter } from "./generate-command.ts";

const GENERATED_DIR = "generated";
const COMMANDS_DIR = "commands";

/** A generated file that differs from what its source produces now. */
export interface Drift {
	path: string;
	reason: "missing" | "edited" | "stale";
}

/**
 * Every adapter the sources of `agentsDir` produce, sorted by path: one directory per agent holding
 * `agent.json` and `prompt.md` (`generated/` and `commands/` excepted), and one directory per
 * slash command under `commands/` holding `command.json` and `prompt.md`.
 * Contract: throws with the file path when a spec is not valid JSON or fails its schema.
 */
export function generateAll(agentsDir: string): GeneratedFile[] {
	const agents = readdirSync(agentsDir, { withFileTypes: true })
		.filter((entry) => entry.isDirectory() && entry.name !== GENERATED_DIR && entry.name !== COMMANDS_DIR)
		.filter((entry) => existsSync(join(agentsDir, entry.name, "agent.json")))
		.flatMap((entry) => generateAgent(join(agentsDir, entry.name)));

	return [...agents, ...generateCommands(join(agentsDir, COMMANDS_DIR))].sort((a, b) =>
		a.relativePath < b.relativePath ? -1 : 1,
	);
}

/**
 * Compares `agentsDir/generated/` with a fresh generation, without writing: `[]` when in sync,
 * else each missing, hand edited or stale file. `check:agents` fails on any entry.
 */
export function findDrift(agentsDir: string): Drift[] {
	const expected = generateAll(agentsDir);
	const expectedPaths = new Set(expected.map(({ relativePath }) => relativePath));
	const generatedDir = join(agentsDir, GENERATED_DIR);

	const changed = expected.flatMap(({ relativePath, content }): Drift[] => {
		const path = join(generatedDir, relativePath);

		if (!existsSync(path)) return [{ path: relativePath, reason: "missing" }];

		return readFileSync(path, "utf8") === content ? [] : [{ path: relativePath, reason: "edited" }];
	});
	const stale = listFiles(generatedDir)
		.filter((path) => !expectedPaths.has(path))
		.map((path): Drift => ({ path, reason: "stale" }));

	return [...changed, ...stale];
}

/**
 * Writes every adapter under `agentsDir/generated/` and returns their relative paths.
 * Stale files are left for the caller to remove: `findDrift` keeps reporting them.
 */
export function writeGenerated(agentsDir: string): string[] {
	return generateAll(agentsDir).map(({ relativePath, content }) => {
		const path = join(agentsDir, GENERATED_DIR, relativePath);

		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, content);

		return relativePath;
	});
}

function generateAgent(dir: string): GeneratedFile[] {
	const specPath = join(dir, "agent.json");
	const parsed = AgentSpecSchema.safeParse(readJson(specPath));

	if (!parsed.success) throw new Error(`${specPath}: ${parsed.error.message}`);

	const prompt = readFileSync(join(dir, "prompt.md"), "utf8");

	return HARNESSES.map((harness) => generateAdapter(parsed.data, prompt, harness));
}

function generateCommands(commandsDir: string): GeneratedFile[] {
	if (!existsSync(commandsDir)) return [];

	return readdirSync(commandsDir, { withFileTypes: true })
		.filter((entry) => entry.isDirectory() && existsSync(join(commandsDir, entry.name, "command.json")))
		.flatMap((entry) => generateCommand(join(commandsDir, entry.name)));
}

function generateCommand(dir: string): GeneratedFile[] {
	const specPath = join(dir, "command.json");
	const parsed = CommandSpecSchema.safeParse(readJson(specPath));

	if (!parsed.success) throw new Error(`${specPath}: ${parsed.error.message}`);

	const prompt = readFileSync(join(dir, "prompt.md"), "utf8");

	return HARNESSES.map((harness) => generateCommandAdapter(parsed.data, prompt, harness));
}

function readJson(path: string): unknown {
	try {
		return JSON.parse(readFileSync(path, "utf8"));
	} catch (error) {
		throw new Error(`${path}: ${describeError(error)}`);
	}
}

function listFiles(generatedDir: string, relativeDir = ""): string[] {
	const dir = join(generatedDir, relativeDir);

	if (!existsSync(dir)) return [];

	return readdirSync(dir, { withFileTypes: true })
		.flatMap((entry) => {
			const relative = relativeDir === "" ? entry.name : `${relativeDir}/${entry.name}`;

			return entry.isDirectory() ? listFiles(generatedDir, relative) : [relative];
		})
		.sort();
}
