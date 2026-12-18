import { existsSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { successEnvelope } from "@packages/contract/envelope";
import type { CommandResult } from "@packages/contract/outputs";
import { type Command, type CommandContext, flagOption, type OptionValues, stringOption } from "@packages/kit/command";
import { UsageError } from "@packages/kit/errors";
import { statementFingerprint } from "@packages/kit/fingerprint";
import type { Session } from "@packages/pg/connection";
import { assertMeasurableQuery } from "@packages/pg/guard";
import { resolveRepo } from "@packages/pg/repo-images";
import { findGitRoot } from "@packages/pg/url";
import { plainUi } from "@packages/tui/ui";
import type { EmittedQuerySource } from "../application/ports/emitted-query-source.port.ts";
import { FINDING_THRESHOLDS } from "../domain/plan-analysis.ts";
import {
	type Dossier,
	type EnvironmentFacts,
	environmentFacts,
	type InvestigatedStatement,
	investigateStatement,
	type StatementSource,
} from "../services/investigation.ts";
import {
	fileLocation,
	MEASURE_OPTIONS,
	type MeasureSettings,
	measureSettings,
	QUERY_SOURCE_OPTIONS,
	readParams,
	readQuery,
} from "../services/query-input.ts";
import { investigationText } from "./investigate-report.ts";

const COMMAND = "investigate";

export function createInvestigateCommand(emittedQueries: EmittedQuerySource): Command<Session> {
	return {
		name: COMMAND,
		usage:
			'investigate (--file q.sql | -e "SQL" | stdin | --drizzle snippet.ts --repo DIR [--schema m.ts]... [--run]) [--params JSON] [--runs N] [--setup f.sql]... [--write] [--analyze t] [--out FILE]',
		summary:
			"one deterministic dossier: environment, query, parameters, tables, indexes, statistics, measurements, findings",
		options: {
			...QUERY_SOURCE_OPTIONS,
			...MEASURE_OPTIONS,
			drizzle: { type: "string" },
			repo: { type: "string" },
			schema: { type: "string", multiple: true },
			run: { type: "boolean" },
			driver: { type: "string" },
			out: { type: "string" },
		},
		help: [
			"  query           same inputs as explain, or --drizzle <snippet> --repo DIR (params from the snippet; with --run",
			"                  every distinct statement is investigated, grouped with its call count)",
			"  parameters      --params gives one scenario 'given'; without it each $n is mapped to its column (col = $n,",
			"                  <, <=, >, >=, LIKE, ILIKE, IN ($n, ...), = ANY($n), aliases from FROM/JOIN) and two or three",
			"                  scenarios come from pg_stats: hot = most_common_vals[1] (else median histogram bound), cold =",
			"                  last most_common_vals (else histogram_bounds[1]), rare = median histogram bound when the column",
			"                  has most_common_vals too (they hold none of it); several params of one table come from one real",
			"                  row, the middle one for that value, and a range with two bounds spans one histogram bucket. Cast",
			"                  to the column type; a $n compared with no column (pg_stat_statements text) takes LIMIT 10,",
			"                  OFFSET 0, boolean true or json '[]' (Drizzle's literals, typed by the server); any other",
			"                  unmapped param is an error",
			"  a write         (--write) its values too: a fresh key for an INSERT, an existing then a fresh one for an upsert or",
			"                  a MERGE, rows no foreign key keeps for a DELETE; a scenario the server refuses is left out, named",
			"  measurements    per scenario: custom plan (first run apart, warm median, min/max over --runs) and the generic",
			"                  plan when the query has parameters (a finding only when PostgreSQL would switch to it);",
			"                  buffers are the primary metric, planning apart",
			"  --out FILE      also write the dossier (text, or JSON with --json); refused inside a git repository",
			"  order           fixed sections; tables and indexes by size desc then name; findings by node buffers",
			"                  (shared hit + read) desc, then rule, path, node, scenario: time is shown, never decides",
			"  finding thresholds:",
			...FINDING_THRESHOLDS.map(([name, value, meaning]) => `    ${name} = ${value}: ${meaning}`),
		].join("\n"),
		run: async (context) => {
			const out = checkOutPath(stringOption(context.values, "out"), context.cwd);
			const sources = await statementSources(context, emittedQueries);
			const session = await context.connect();

			context.progress.step("reading the environment");

			const environment = await environmentFacts(session, repoOf(context), await drizzleOf(context, emittedQueries));
			const statements = await investigateAll(session, measureSettings(context), sources);
			const dossier = { environment, statements };
			const text = investigationText(dossier, flagOption(context.values, "run"), context.ui);

			if (out) writeFileSync(out, dossierFile(dossier, context.values, session));

			return {
				text: out ? `dossier written to ${out}\n${text}` : text,
				json: dossier satisfies CommandResult<"investigate">,
				findings: statements.flatMap((statement) => statement.findings),
				statements: sources.map((source) => statementFingerprint(source.query.text)),
			};
		},
	};
}

async function investigateAll(
	session: Session,
	settings: MeasureSettings,
	sources: StatementSource[],
): Promise<InvestigatedStatement[]> {
	const statements: InvestigatedStatement[] = [];

	for (const [index, source] of sources.entries())
		statements.push(
			await investigateStatement(session, statementSettings(settings, index, sources.length), source, index + 1),
		);

	return statements;
}

function statementSettings(settings: MeasureSettings, index: number, total: number): MeasureSettings {
	if (total === 1) return settings;

	return { ...settings, progress: settings.progress.within(`statement ${index + 1}/${total}`) };
}

function dossierFile(dossier: Dossier, values: OptionValues, session: Session): string {
	if (flagOption(values, "json")) return JSON.stringify(successEnvelope(COMMAND, dossier, session), null, 2);

	return `${investigationText(dossier, flagOption(values, "run"), plainUi)}\n`;
}

function checkOutPath(path: string | undefined, cwd: string): string | undefined {
	if (!path) return undefined;

	const target = resolve(cwd, path);
	let existing = dirname(target);

	while (!existsSync(existing) && dirname(existing) !== existing) existing = dirname(existing);

	const repo = findGitRoot(existing);

	if (repo)
		throw new UsageError(
			`--out ${target} is inside the git repository ${repo}: write the dossier outside the target repo (a scratch directory).`,
		);

	return target;
}

async function statementSources(
	context: CommandContext<Session>,
	emittedQueries: EmittedQuerySource,
): Promise<StatementSource[]> {
	const snippet = stringOption(context.values, "drizzle");

	if (!snippet) return [await sqlSource(context)];

	const repoDir = stringOption(context.values, "repo");

	if (!repoDir) throw new UsageError("--drizzle needs --repo <package dir>.");

	const emitted = await emittedQueries.capture({ context, snippet, repo: repoDir });
	const write = flagOption(context.values, "write");

	return emitted.map((statement) => ({
		query: assertMeasurableQuery(statement.sql, "drizzle", write),
		params: statement.params,
		paramSource: statement.source,
		calls: statement.count,
		location: statement.location,
	}));
}

async function sqlSource(context: CommandContext<Session>): Promise<StatementSource> {
	const given = stringOption(context.values, "params") !== undefined;
	const query = await readQuery(context.values, context.cwd);

	return {
		query,
		params: given ? readParams(context.values) : undefined,
		paramSource: given ? "--params" : "statistics (pg_stats)",
		calls: 1,
		location: fileLocation(context.values, query),
	};
}

function repoOf(context: CommandContext<Session>): string | undefined {
	return resolveRepo(stringOption(context.values, "repo"), context.cwd);
}

async function drizzleOf(
	context: CommandContext<Session>,
	emittedQueries: EmittedQuerySource,
): Promise<EnvironmentFacts["drizzle"]> {
	const repoOption = stringOption(context.values, "repo");

	if (!stringOption(context.values, "drizzle") || !repoOption) return undefined;

	return emittedQueries.environment(resolve(context.cwd, repoOption));
}
