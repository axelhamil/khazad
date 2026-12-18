import type { CommandResult } from "@packages/contract/outputs";
import { type Command, listOption, type OptionSpec, type OptionValues, stringOption } from "@packages/kit/command";
import { UsageError } from "@packages/kit/errors";
import { bytes, int, truncate } from "@packages/kit/format";
import type { Session } from "@packages/pg/connection";
import { assertMeasurableQuery } from "@packages/pg/guard";
import type { Ui } from "@packages/tui/ui";
import type { VerifyCheck } from "../domain/verification.ts";
import type { VerifyScenario } from "../infrastructure/param-mapping.ts";
import {
	measureSettings,
	QUERY_SOURCE_OPTIONS,
	READ_MEASURE_OPTIONS,
	readParams,
	readQuery,
	readText,
	setupScripts,
} from "../services/query-input.ts";
import { type Proposal, type Verification, verifyProposal } from "../services/verification.ts";

const VERIFY_OPTIONS: OptionSpec = {
	...QUERY_SOURCE_OPTIONS,
	...READ_MEASURE_OPTIONS,
	"after-file": { type: "string" },
	index: { type: "string", multiple: true },
	"after-setup": { type: "string", multiple: true },
	"tenant-column": { type: "string", multiple: true },
};

export const verifyCommand: Command<Session> = {
	name: "verify",
	usage:
		'verify (--file q.sql | -e "SQL" | stdin) [--params JSON] [--after-file q2.sql] [--index "DDL"]... [--after-setup f.sql]... [--tenant-column c]... [--runs N] [--setup f.sql]... [--analyze t]',
	summary: "deterministic checks of a proposed fix on hot, cold and largest tenant values, generic plan and write cost",
	options: VERIFY_OPTIONS,
	help: [
		"  proposal        the query (read only), a candidate as in compare (--after-file, --index, --after-setup)",
		"  scenarios       given (--params), then from pg_stats as investigate: hot = most_common_vals[1] (else median",
		"                  histogram bound), cold = last most_common_vals (else histogram_bounds[1]); largest_tenant when a",
		"                  $n compares a --tenant-column (config tenantColumns): its value with the most rows (count(*),",
		"                  ties by value), other params hot. Picked by rule, no randomness, printed; without --params an",
		"                  unmapped $n is an error, with --params only given runs",
		"  checks          per scenario: same_rows (row count + md5 of the ordered rows), no_regression (candidate",
		"                  shared hit + read grow by more than 10 % = fail), generic_plan (the candidate's generic plan",
		"                  has another shape and reads > 1.5x its custom plan = fail); per index: write_cost (its",
		"                  first 100 rows in physical order deleted and reinserted, then updated in place, EXPLAIN",
		"                  WAL and buffers without then with the index; informs, never fails; inconclusive when the",
		"                  sample write errors), status pass, fail or inconclusive",
		"  verdict         reject on any failed check or when no scenario wins by the compare keep rule, else keep",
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

	if (query.writes) throw new UsageError("verify compares the rows of a read query: it cannot verify a write.");

	const afterFile = stringOption(values, "after-file");
	const candidateQuery = afterFile ? assertMeasurableQuery(readText(afterFile, cwd), afterFile, false) : query;
	const candidate = {
		query: candidateQuery,
		indexes: listOption(values, "index"),
		setups: setupScripts(listOption(values, "after-setup"), "after-setup", cwd),
	};

	if (candidateQuery === query && candidate.indexes.length === 0 && candidate.setups.length === 0)
		throw new UsageError("verify needs a candidate: --after-file, --index or --after-setup.");

	return {
		query,
		params: stringOption(values, "params") === undefined ? undefined : readParams(values),
		candidate,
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

	const text = [
		[ui.field("query", truncate(proposal.query.text, 300)), ...rewrite, ...indexes].join("\n"),
		ui.section("Scenarios", scenariosText(verification.scenarios, ui)),
		ui.section("Checks", checksText(verification.checks, ui)),
		ui.section("Verdict", ui.box(ui.verdict(verdict.decision, verdict.reason))),
	].join("\n");

	return `${text}${ui.recap(`${ui.badge(verdict.decision)}  ${verdict.reason}`)}`;
}

function scenariosText(scenarios: VerifyScenario[], ui: Ui): string {
	const rows = scenarios.map((scenario) => [
		scenario.name,
		JSON.stringify(scenario.params),
		scenario.values.map((value) => `$${value.param} ${value.column}: ${value.rule}`).join("; ") || "--params",
	]);

	return ui.table(["scenario", "params", "picked by"], rows);
}

function checksText(checks: VerifyCheck[], ui: Ui): string {
	const rows = checks.map((check) => [check.check, check.scenario ?? "", statusOf(check, ui), detailOf(check)]);
	const notes = checks
		.filter((check) => check.status !== "pass" || check.check === "write_cost")
		.map((check) => `${check.check} ${check.scenario ?? check.index ?? ""}: ${check.reason}`);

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
