import { RULE_IDS } from "@packages/contract/rule-ids";
import { z } from "zod";

const SQL = z.string().min(1).describe("One SQL statement to measure; it runs read only and rolled back.");

const PARAMS = z
	.array(z.union([z.string(), z.number(), z.boolean(), z.null()]))
	.optional()
	.describe("Values bound to $1..$n; without them each parameter is mapped to its column statistics.");

/** What a tool runs: the arguments of the khazad CLI and the query text sent on its stdin. */
interface Invocation {
	args: string[];
	stdin?: string;
}

/** A khazad command exposed as a read-only MCP tool: its input schema and how an input maps to an invocation. */
export interface ToolSpec {
	name: string;
	description: string;
	input: z.ZodObject;
	invocation(input: unknown): Invocation;
}

interface ToolDefinition<TShape extends z.ZodRawShape> {
	name: string;
	description: string;
	input: z.ZodObject<TShape>;
	command(input: z.infer<z.ZodObject<TShape>>): Invocation;
}

function tool<TShape extends z.ZodRawShape>({ command, ...definition }: ToolDefinition<TShape>): ToolSpec {
	return { ...definition, invocation: (input) => command(definition.input.parse(input)) };
}

function optionPair(flag: string, value: string | number | undefined): string[] {
	return value === undefined ? [] : [flag, String(value)];
}

function paramsPair(params: readonly unknown[] | undefined): string[] {
	return params === undefined ? [] : ["--params", JSON.stringify(params)];
}

const probe = tool({
	name: "probe",
	description:
		"Server version, EXPLAIN capabilities, key settings, extensions and top tables of the local database. Read only.",
	input: z.object({ repo: z.string().optional().describe("Directory to scan for compose files and Dockerfiles.") }),
	command: ({ repo }) => ({ args: ["probe", ...optionPair("--repo", repo)] }),
});

const investigate = tool({
	name: "investigate",
	description:
		"One deterministic dossier on a query: environment, tables, indexes, statistics, measurements per scenario, findings. Read only, rolled back.",
	input: z.object({
		sql: SQL,
		params: PARAMS,
		runs: z.number().int().min(1).max(20).optional().describe("EXPLAIN ANALYZE runs (default 5)."),
	}),
	command: ({ sql, params, runs }) => ({
		args: ["investigate", ...paramsPair(params), ...optionPair("--runs", runs)],
		stdin: sql,
	}),
});

const adviseIndex = tool({
	name: "advise-index",
	description:
		"Btree index candidates for a query, screened with hypopg, measured for real in rolled back transactions, one winner on buffers. Proposes only: nothing is created.",
	input: z.object({
		sql: SQL,
		params: PARAMS,
		top: z.number().int().min(1).max(10).optional().describe("Candidates measured as real indexes (default 3)."),
		maxColumns: z.number().int().min(1).max(4).optional().describe("Widest candidate (default 3)."),
	}),
	command: ({ sql, params, top, maxColumns }) => ({
		args: [
			"advise-index",
			...paramsPair(params),
			...optionPair("--top", top),
			...optionPair("--max-columns", maxColumns),
		],
		stdin: sql,
	}),
});

const audit = tool({
	name: "audit",
	description:
		"Index and table health: unused, duplicate, redundant, invalid, unindexed foreign keys, bloat, cache, sequences. Proposals only.",
	input: z.object({}),
	command: () => ({ args: ["audit"] }),
});

const rules = tool({
	name: "rules",
	description: "Explain the finding rules: the list with one line each, or the fiche of one rule id. No database.",
	input: z.object({ ruleId: z.enum(RULE_IDS).optional().describe("A rule id as printed in findings.") }),
	command: ({ ruleId }) => ({ args: ["rules", ...(ruleId ? [ruleId] : [])] }),
});

/**
 * The tools of the server, in documentation order. Contract: no input names a database URL, a file,
 * a setup, `--write`, `--analyze` or a snippet, so a client (possibly prompt injected) can only measure
 * a query on the database the CLI resolves, read only and rolled back.
 */
export const TOOLS = [probe, investigate, adviseIndex, audit, rules];
