import type { CommandResult } from "@packages/contract/outputs";
import { type Command, listOption, type OptionSpec, type OptionValues, stringOption } from "@packages/kit/command";
import { bytes, int, truncate } from "@packages/kit/format";
import type { Session } from "@packages/pg/connection";
import type { Ui } from "@packages/tui/ui";
import type { VerifyCheck } from "../domain/verification.ts";
import type { VerifyScenario } from "../infrastructure/param-mapping.ts";
import {
	assertCandidate,
	CANDIDATE_INDEX_OPTIONS,
	measureSettings,
	QUERY_SOURCE_OPTIONS,
	READ_MEASURE_OPTIONS,
	readCandidate,
	readParams,
	readQuery,
	setupScripts,
} from "../services/query-input.ts";
import { type Proposal, type Verification, verifyProposal } from "../services/verification.ts";

const VERIFY_OPTIONS: OptionSpec = {
	...QUERY_SOURCE_OPTIONS,
	...READ_MEASURE_OPTIONS,
	write: { type: "boolean" },
	"after-file": { type: "string" },
	...CANDIDATE_INDEX_OPTIONS,
	"after-setup": { type: "string", multiple: true },
	"tenant-column": { type: "string", multiple: true },
};

export const verifyCommand: Command<Session> = {
	name: "verify",
	usage:
		'verify (--file q.sql | -e "SQL" | stdin) [--params JSON] [--after-file q2.sql] [--index "DDL"]... [--index-file i.sql]... [--after-setup f.sql]... [--tenant-column c]... [--runs N] [--setup f.sql]... [--write] [--analyze t]',
	summary:
		"deterministic checks of a proposed fix on hot, cold, rare and largest tenant values, generic plan and write cost",
	options: VERIFY_OPTIONS,
	help: [
		"  proposal        the query (--write when it changes or locks rows), a candidate as in compare (--after-file,",
		"                  --index, --index-file, --after-setup)",
		"  scenarios       given (--params), then from pg_stats as investigate: hot = most_common_vals[1] (else median",
		"                  histogram bound), cold = last most_common_vals (else histogram_bounds[1]), rare = median",
		"                  histogram bound of a column that has most_common_vals too; largest_tenant when a $n compares a",
		"                  --tenant-column (config tenantColumns): its value with the most rows (count(*), ties by value).",
		"                  Params of one table come from one real row of it. Picked by rule, no randomness, printed;",
		"                  without --params an unmapped $n is an error, with --params only given runs",
		"  checks          per scenario: same_rows (row count + md5 of the rows sorted as text, then for a rewrite the order",
		"                  the ORDER BY asks for: rows tied for it may swap, one dropped or not provable is inconclusive),",
		"                  no_regression (fail when shared hit + read grow by more than 10 % and 4 blocks, on a new spill to",
		"                  disk, or when every warm run of two rounds is slower by >= 30 %, see compare), generic_plan (fail",
		"                  when PostgreSQL switches to the candidate's generic plan after 5 executions on the values of a",
		"                  scenario, that plan has another shape and reads > 1.5x its custom plan, and the baseline's generic",
		"                  plan did not read as much already); per index: write_cost (its first 100 rows in physical order",
		"                  deleted and reinserted, then their key updated to another value, EXPLAIN WAL and buffers without",
		"                  then with the index, triggers of the table off; informs, never fails; inconclusive when the sample",
		"                  write errors), status pass, fail or inconclusive",
		"  a write         same_rows compares the old and new rows of every table the write, a cascade or a trigger changes",
		"                  (baseline run twice, then the candidate, each rolled back): a column that varies on each run of",
		"                  both sides is left out and named (excluded); what cannot be compared, or over 100,000 rows, is",
		"                  inconclusive. A write of many rows leaves dead rows the next run reads: no_regression is",
		"                  inconclusive when its two rounds disagree or its plan changed on them (VACUUM between commands)",
		"  verdict         reject on any failed check, when no scenario wins by the compare keep rule, or when a rewrite is",
		"                  not proved to return the rows in the same order or to change the same rows, else keep",
	].join("\n"),
	run: async (context) => {
		const proposal = await readProposal(context.values, context.cwd);
		const settings = measureSettings(context);
		const verification = await verifyProposal(await context.connect(), settings, proposal);

		return {
			text: verificationText(proposal, verification, context.ui),
			json: {
				query: proposal.query.text,
				candidateQuery: proposal.candidate.query.text,
				indexes: proposal.candidate.indexes,
				scenarios: verification.scenarios,
				checks: verification.checks,
				verdict: verification.verdict,
			} satisfies CommandResult<"verify">,
		};
	},
};

async function readProposal(values: OptionValues, cwd: string): Promise<Proposal> {
	const query = await readQuery(values, cwd);

	const change = readCandidate(values, cwd, query);
	const setups = setupScripts(change.setupPaths, "after-setup", cwd);

	assertCandidate("verify", query, change);

	return {
		query,
		params: stringOption(values, "params") === undefined ? undefined : readParams(values),
		candidate: { query: change.query, indexes: change.indexes, setups },
		tenantColumns: listOption(values, "tenant-column"),
	};
}

function verificationText(proposal: Proposal, verification: Verification, ui: Ui): string {
	const rewrite =
		proposal.candidate.query === proposal.query
			? []
			: [ui.field("candidate query", truncate(proposal.candidate.query.text, 300))];
	const indexes = proposal.candidate.indexes.map((ddl) => ui.field("candidate index", ddl));
	const { verdict } = verification;

	return [
		[ui.field("query", truncate(proposal.query.text, 300)), ...rewrite, ...indexes].join("\n"),
		ui.section("Scenarios", scenariosText(verification.scenarios, ui)),
		ui.section("Checks", checksText(verification.checks, ui)),
		ui.section("Verdict", ui.box(ui.verdict(verdict.decision, verdict.reason))),
	].join("\n");
}

function scenariosText(scenarios: VerifyScenario[], ui: Ui): string {
	const rows = scenarios.map((scenario) => [
		scenario.name,
		JSON.stringify(scenario.params),
		scenario.values.map((value) => `$${value.param} ${value.column || value.operator}: ${value.rule}`).join("; ") ||
			"--params",
	]);

	return ui.table(["scenario", "params", "picked by"], rows);
}

function checksText(checks: VerifyCheck[], ui: Ui): string {
	const rows = checks.map((check) => [check.check, check.scenario ?? "", statusOf(check, ui), detailOf(check)]);
	const notes = checks
		.filter((check) => check.status !== "pass" || check.check === "write_cost")
		.map((check) => ui.tone(`${check.check} ${check.scenario ?? check.index ?? ""}: ${check.reason}`, "muted"));

	return [ui.table(["check", "scenario", "status", "measured"], rows), ...notes].join("\n");
}

function statusOf({ status }: VerifyCheck, ui: Ui): string {
	if (status === "pass") return ui.tone(status, "good");

	return ui.tone(status, status === "fail" ? "bad" : "warn");
}

function detailOf(check: VerifyCheck): string {
	if (check.check !== "write_cost")
		return Object.entries(check.numbers)
			.map(([name, value]) => `${name} ${int(value)}`)
			.join(", ");

	const extra = (name: string) => {
		const value = check.numbers[`${name}_extra_wal_bytes`];

		return value === undefined ? [] : [`${name} +${bytes(value)} WAL`];
	};
	const measured = [...extra("insert"), ...extra("update")];

	return measured.length > 0 ? `${measured.join(", ")} on ${int(check.numbers.sample_rows)} rows` : "";
}
