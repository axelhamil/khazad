import { RULE_IDS } from "@packages/contract/rule-ids";
import { z } from "zod";
import type { Project } from "./project.ts";
import {
	asDirectory,
	asFiles,
	asFlag,
	asJson,
	asJsonList,
	asPositional,
	asQueryFile,
	asValue,
	type Invocation,
	onStdin,
	required,
	type ToolInput,
} from "./tool-input.ts";

/**
 * A khazad command exposed as an MCP tool, as data: `command` is the CLI command, `inputs` what a client may pass.
 * `builds` marks a command that builds an index for real (rolled back, but planner counters move), `write` how it
 * treats a statement that writes, `oneOf` the inputs of which at least one is needed.
 */
export interface ToolSpec {
	name: string;
	title: string;
	command: readonly string[];
	description: string;
	inputs: Readonly<Record<string, ToolInput>>;
	builds?: boolean;
	write?: "with --allow-writes";
	oneOf?: readonly string[];
}

const MAX_SQL = 100_000;

const sqlText = z.string().min(1).max(MAX_SQL);
const paramList = z.array(z.union([z.string().max(1000), z.number(), z.boolean(), z.null()])).max(100);

const sql = required(
	onStdin("sql", sqlText.describe("One SQL statement, without EXPLAIN and without a trailing script.")),
);

const params = asJson(
	"params",
	paramList.describe("Values bound to $1..$n. Pass realistic ones: the plan depends on them."),
);

const mappedParams = asJson(
	"params",
	paramList.describe(
		"Values bound to $1..$n. Left out, khazad picks hot, cold and rare values from the column statistics, as real rows hold them.",
	),
);

const runs = asValue(
	"runs",
	z.number().int().min(1).max(20).describe("EXPLAIN ANALYZE runs (default 5); fewer on a slow query."),
);

const candidateSql = asQueryFile(
	"after-file",
	sqlText.describe("Rewrite of the query to measure against it, same params."),
);

const indexes = asFiles(
	"index-file",
	z
		.array(z.string().min(1).max(2000))
		.min(1)
		.max(5)
		.describe('Candidate indexes, one "CREATE INDEX ON t (a, b)" each, without CONCURRENTLY.'),
);

const tenantColumns = asValue(
	"tenant-column",
	z.array(z.string().min(1).max(200)).min(1).max(20).describe("Tenant columns: col, table.col or schema.table.col."),
);

const repo = asDirectory(
	"repo",
	z.string().min(1).describe("Directory inside the project, relative to it (default: the project)."),
);

/**
 * The tools of the server, in the order an agent uses them. Contract: no input names a database URL, a file, a
 * setup, `--write`, `--analyze` or a snippet, so a client (possibly prompt injected) can only measure SQL on the
 * database the CLI resolves, rolled back; a directory stays in the project of the server.
 */
export const TOOLS: readonly ToolSpec[] = [
	{
		name: "probe",
		title: "Database facts",
		command: ["probe"],
		description:
			"Facts of the local PostgreSQL: version, EXPLAIN options, key settings, extensions, largest tables. Call it first: it also proves the database is reachable.",
		inputs: {
			repo: asDirectory(
				"repo",
				z.string().min(1).describe("Directory inside the project to scan for compose files and Dockerfiles."),
			),
		},
	},
	{
		name: "statements",
		title: "Costliest statements",
		command: ["statements"],
		description:
			"The costliest statements of pg_stat_statements with calls, times and blocks: where to start when no slow query is given. Young counters rank badly, check their age.",
		inputs: {
			limit: asValue("limit", z.number().int().min(1).max(50).describe("Statements to list (default 10).")),
			order: asValue("order", z.enum(["total", "mean", "read", "calls"]).describe("Ranking (default total time).")),
		},
	},
	{
		name: "investigate",
		title: "Query dossier",
		command: ["investigate"],
		description:
			"Diagnose one slow query: tables, indexes, column statistics, measures on hot, cold and rare parameters, generic plan when the server would pick it, findings with rule ids. Start here, before proposing a fix.",
		inputs: { sql, params: mappedParams, runs },
		write: "with --allow-writes",
	},
	{
		name: "explain",
		title: "Measure a query",
		command: ["explain"],
		description:
			"Measure one query with EXPLAIN ANALYZE: first run, warm medians, buffers, plan, findings. Lighter than investigate when you only need numbers on given parameters.",
		inputs: {
			sql,
			params,
			runs,
			generic: asFlag("generic", z.boolean().describe("Also measure the generic plan of a prepared statement.")),
		},
		write: "with --allow-writes",
	},
	{
		name: "advise-index",
		title: "Find the best index",
		command: ["advise-index"],
		description:
			"Find the index for a query: candidates from its plan, screened with HypoPG, the best ones built for real and rolled back, one winner on buffers. No winner means no index helps.",
		inputs: {
			sql,
			params,
			alsoParams: asJsonList(
				"also-params",
				z
					.array(paramList)
					.min(1)
					.max(5)
					.describe("Other parameter sets the index must not slow down, such as the rare values."),
			),
			runs,
			top: asValue("top", z.number().int().min(1).max(10).describe("Candidates built for real (default 3).")),
			maxColumns: asValue("max-columns", z.number().int().min(1).max(4).describe("Widest candidate (default 3).")),
		},
		builds: true,
		write: "with --allow-writes",
	},
	{
		name: "compare",
		title: "Compare a fix",
		command: ["compare"],
		description:
			"Measure a query before and after your own index or rewrite, with a keep or reject verdict decided on buffers. The index is built for real and rolled back.",
		inputs: {
			sql,
			params,
			runs,
			candidateSql,
			indexes,
			checkResults: asFlag(
				"check-results",
				z.boolean().describe("Also compare the rows and their order: set it for a rewrite."),
			),
		},
		builds: true,
		write: "with --allow-writes",
		oneOf: ["candidateSql", "indexes"],
	},
	{
		name: "verify",
		title: "Verify a fix",
		command: ["verify"],
		description:
			"Last check before you recommend a fix: same rows read in the same order, or changed to the same content by a write, no regression (buffers, spills, time) on hot, cold, rare and largest tenant values, generic plan, write cost of the index. Recommend it only on keep.",
		inputs: { sql, params: mappedParams, runs, candidateSql, indexes, tenantColumns },
		builds: true,
		write: "with --allow-writes",
		oneOf: ["candidateSql", "indexes"],
	},
	{
		name: "audit",
		title: "Index and table health",
		command: ["audit"],
		description:
			"Health of the whole database: unused, duplicate, redundant and invalid indexes, foreign keys without an index, bloat, cache, sequences. Proposals only.",
		inputs: {},
	},
	{
		name: "security",
		title: "Security review",
		command: ["security"],
		description:
			"Every security rule in one report: injection and lost filters in Drizzle code, migrations, roles, grants, RLS and tenant gaps, drizzle-orm CVEs. A rule that could not run is listed as not checked.",
		inputs: {
			repo,
			tenantColumns,
			appRole: asValue("app-role", z.string().min(1).max(63).describe("Role the application connects as.")),
			offline: asFlag("offline", z.boolean().describe("Code and migrations only, no database.")),
		},
	},
	{
		name: "migrations-lint",
		title: "Lint migrations",
		command: ["migrations", "lint"],
		description:
			"Read the drizzle-kit SQL migrations and report the lock of each change, table rewrites, security regressions and the safer SQL. No database.",
		inputs: {
			dir: asDirectory(
				"migrations",
				z.string().min(1).describe("Migrations folder inside the project (default: the config, else ./drizzle)."),
			),
			pgVersion: asValue("pg-version", z.number().int().min(13).max(19).describe("PostgreSQL major (default 18).")),
		},
	},
	{
		name: "rules",
		title: "Explain a rule",
		command: ["rules"],
		description:
			"The fiche of one rule id found in a result: cause, how to read it in the plan, the fix. Without a rule id, the list. No database.",
		inputs: { ruleId: asPositional("rule_id", z.enum(RULE_IDS).describe("A rule id as printed in findings.")) },
	},
];

/** The strict input schema of a tool: an unknown input is refused, and `oneOf` is enforced. */
export function inputSchema({ inputs, oneOf }: ToolSpec): z.ZodObject {
	const shape = Object.fromEntries(
		Object.entries(inputs).map(([name, { schema, required }]) => [name, required ? schema : schema.optional()]),
	);
	const schema = z.strictObject(shape);

	if (!oneOf) return schema;

	return schema.refine((values) => oneOf.some((name) => values[name] !== undefined), `give ${oneOf.join(" or ")}`);
}

/** The khazad run a validated input asks for; throws a UsageError on a directory outside the project. */
export function invocationOf(spec: ToolSpec, values: Readonly<Record<string, unknown>>, project: Project): Invocation {
	const parts = Object.entries(spec.inputs)
		.filter(([name]) => values[name] !== undefined)
		.map(([name, { encode }]) => encode(values[name], project));

	return {
		args: [...spec.command, ...parts.flatMap(({ args = [] }) => args)],
		files: parts.flatMap(({ files = [] }) => files),
		queries: parts.flatMap(({ queries = [] }) => queries),
		stdin: parts.find(({ stdin }) => stdin !== undefined)?.stdin,
	};
}
