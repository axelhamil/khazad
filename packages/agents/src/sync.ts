import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describeError } from "@packages/kit/errors";
import type { z } from "zod";
import { AgentSpecSchema } from "./agent.schema.ts";
import { CommandSpecSchema } from "./command.schema.ts";
import { type GeneratedFile, generateAdapter, HARNESSES, type Harness } from "./generate.ts";
import { generateCommandAdapter } from "./generate-command.ts";
import { listFiles } from "./list-files.ts";

const GENERATED_DIR = "generated";
const COMMANDS_DIR = "commands";

/** A generated file that differs from what its source produces now. */
export interface Drift {
	path: string;
	reason: "missing" | "edited" | "stale";
}

/**
 * Every adapter the sources of `agentsDir` produce, sorted by path: one directory per agent holding
 * `agent.json` and `prompt.md`, and one per slash command under `commands/` holding `command.json`
 * and `prompt.md`.
 * Contract: throws with the file path when a spec is not valid JSON or fails its schema.
 */
export function generateAll(agentsDir: string): GeneratedFile[] {
	const agents = generateFrom(agentsDir, "agent.json", AgentSpecSchema, generateAdapter);
	const commands = generateFrom(
		join(agentsDir, COMMANDS_DIR),
		"command.json",
		CommandSpecSchema,
		generateCommandAdapter,
	);

	return [...agents, ...commands].sort((a, b) => (a.relativePath < b.relativePath ? -1 : 1));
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
		.sort()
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

function generateFrom<Spec>(
	dir: string,
	specFile: string,
	schema: z.ZodType<Spec>,
	adapt: (spec: Spec, prompt: string, harness: Harness) => GeneratedFile,
): GeneratedFile[] {
	if (!existsSync(dir)) return [];

	return readdirSync(dir)
		.filter((name) => existsSync(join(dir, name, specFile)))
		.flatMap((name) => {
			const spec = readSpec(join(dir, name, specFile), schema);
			const prompt = readFileSync(join(dir, name, "prompt.md"), "utf8");

			return HARNESSES.map((harness) => adapt(spec, prompt, harness));
		});
}

function readSpec<Spec>(path: string, schema: z.ZodType<Spec>): Spec {
	const parsed = schema.safeParse(readJson(path));

	if (!parsed.success) throw new Error(`${path}: ${parsed.error.message}`);

	return parsed.data;
}

function readJson(path: string): unknown {
	try {
		return JSON.parse(readFileSync(path, "utf8"));
	} catch (error) {
		throw new Error(`${path}: ${describeError(error)}`);
	}
}
