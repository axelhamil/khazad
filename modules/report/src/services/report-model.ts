import type { Envelope } from "@packages/contract/envelope";
import { type CommandResult, outputSchemas } from "@packages/contract/outputs";
import { SARIF_LEVEL, securitySeverityOf } from "@packages/contract/sarif";
import { storedVerdict } from "@packages/contract/verifier";
import { UsageError } from "@packages/kit/errors";
import { truncate } from "@packages/kit/format";
import type {
	ReportFinding,
	ReportModel,
	ReportProposal,
	ReportStatement,
	ReportVerdict,
	ReportVerification,
} from "../domain/report-model.ts";

type ContractFinding = CommandResult<"explain">["custom"]["findings"][number];
type Measurement = CommandResult<"explain">["custom"];
type Compare = CommandResult<"compare">;

const PLAN_LINES = 60;

/**
 * The report model of a `--json` run: findings with their severity (the SARIF level of the rule),
 * statements with their plan excerpt and verdict, index proposals with their Drizzle line.
 * Contract: a pure function of the envelope; throws `UsageError` for a failed run or a command with no template
 * (`explain`, `compare`, `investigate`, `advise-index`, `drizzle`, `verify` and `security` have one). A verify run
 * shows the proposed verdict and the sql-verifier's, or `unverified` when none is attached. A security rule's
 * finding carries its `security-severity` band, from any command.
 */
export function modelOf(envelope: Envelope): ReportModel {
	if (!envelope.ok)
		throw new UsageError(`the run failed (${envelope.error?.message ?? "no message"}): nothing to report`);

	switch (envelope.command) {
		case "investigate":
			return investigateModel(outputSchemas.investigate.parse(envelope.result));
		case "explain":
			return explainModel(outputSchemas.explain.parse(envelope.result));
		case "compare":
			return compareModel(outputSchemas.compare.parse(envelope.result));
		case "advise-index":
			return adviseModel(outputSchemas["advise-index"].parse(envelope.result));
		case "drizzle":
			return drizzleModel(outputSchemas.drizzle.parse(envelope.result));
		case "verify":
			return verifyModel(outputSchemas.verify.parse(envelope.result));
		case "security":
			return securityModel(outputSchemas.security.parse(envelope.result));
		default:
			throw new UsageError(
				`no report template for ${envelope.command}: render an investigate, explain, compare, advise-index, drizzle, verify or security run`,
			);
	}
}

function emptyModel(command: string): ReportModel {
	return { command, findings: [], statements: [], proposals: [], skipped: [] };
}

function finding(source: ContractFinding, subject: string): ReportFinding {
	return {
		severity: SARIF_LEVEL[source.rule],
		rule: source.rule,
		subject,
		node: source.node,
		hint: source.hint,
		buffers: source.buffers,
		costMs: source.costMs,
		location: source.location ? `${source.location.file}:${source.location.line}` : undefined,
		security: securitySeverityOf(source.rule),
	};
}

function verdict(source: Compare["verdict"]): ReportVerdict {
	return { ...source };
}

function planExcerpt(plan: string): string {
	return plan.split("\n").slice(0, PLAN_LINES).join("\n");
}

function investigateModel(result: CommandResult<"investigate">): ReportModel {
	const model = emptyModel("investigate");

	for (const statement of result.statements) {
		const label = `Statement ${statement.position}`;

		model.findings.push(...statement.findings.map((item) => finding(item, `${label}, ${item.scenario}`)));
		model.statements.push({
			label,
			query: statement.query,
			planExcerpt: statement.measurements[0] ? planExcerpt(statement.measurements[0].textPlan) : undefined,
		});
	}

	return model;
}

function measuredStatement(label: string, query: string, measurement: Measurement): ReportStatement {
	return { label, query, planExcerpt: planExcerpt(measurement.textPlan) };
}

function explainModel(result: CommandResult<"explain">): ReportModel {
	return {
		...emptyModel("explain"),
		findings: result.custom.findings.map((item) => finding(item, "query")),
		statements: [measuredStatement("Query", result.query, result.custom)],
	};
}

function compareModel(result: Compare, label = "Query"): ReportModel {
	const statement: ReportStatement = {
		...measuredStatement(label, result.query, result.after),
		verdict: verdict(result.verdict),
	};

	return {
		...emptyModel("compare"),
		findings: [
			...result.before.findings.map((item) => finding(item, `${label}, before`)),
			...result.after.findings.map((item) => finding(item, `${label}, after`)),
		],
		statements: [statement],
	};
}

function adviseModel(result: CommandResult<"advise-index">): ReportModel {
	const winner: ReportProposal[] = result.winner
		? [
				{
					label: `Index on ${result.winner.candidate.table}`,
					ddl: result.winner.ddl,
					verdict: verdict(result.winner.verdict),
					chosen: true,
					drizzleLine: result.winner.drizzleLine ?? undefined,
					rollout: result.winner.rollout,
					renderError: result.winner.renderError,
				},
			]
		: [];
	const tried = result.tried.map(
		(item, index): ReportProposal => ({
			label: `Tried ${index + 1}`,
			ddl: item.ddl,
			verdict: verdict(item.verdict),
			chosen: false,
		}),
	);

	return {
		...emptyModel("advise-index"),
		statements: [{ label: "Query", query: result.query }],
		proposals: [...winner, ...tried],
		skipped: result.reason ? [result.reason] : [],
	};
}

function drizzleModel(result: CommandResult<"drizzle">): ReportModel {
	if (!("measurements" in result)) return compareOrEmpty(result);

	const model = emptyModel("drizzle");

	result.measurements.forEach((measured, index) => {
		const label = `Statement ${index + 1}`;

		if ("skipped" in measured) {
			model.skipped.push(`${label}: ${measured.skipped}`);

			return;
		}

		const part = "explain" in measured ? explainModel(measured.explain) : compareModel(measured.compare, label);

		model.findings.push(...part.findings.map((item) => ({ ...item, subject: item.subject.replace(/^Query/, label) })));
		model.statements.push(
			...part.statements.map((statement) => ({ ...statement, label, query: truncate(measured.sql, 4000) })),
		);
	});

	return model;
}

function compareOrEmpty(result: CommandResult<"drizzle">): ReportModel {
	return "before" in result ? { ...compareModel(result), command: "drizzle" } : emptyModel("drizzle");
}

function verifyModel(result: CommandResult<"verify">): ReportModel {
	const rewrite: ReportStatement[] =
		result.candidateQuery === result.query ? [] : [{ label: "Candidate query", query: result.candidateQuery }];

	return {
		...emptyModel("verify"),
		statements: [{ label: "Query", query: result.query }, ...rewrite],
		proposals: [
			{
				label: "Candidate",
				ddl: result.indexes.length > 0 ? result.indexes.join("; ") : result.candidateQuery,
				verdict: verification(result),
				chosen: false,
			},
		],
	};
}

function verification(result: CommandResult<"verify">): ReportVerification {
	const proposed = { ...result.verdict };
	const verified = storedVerdict(result.verified);

	if (!result.verified) return { proposed, verified, reason: "no sql-verifier verdict attached to this run" };

	if (result.verified.decision === "confirmed") return { proposed, verified, reason: result.verified.reason };

	return { proposed, verified, reason: result.verified.reason, counterexample: { ...result.verified.counterexample } };
}

function securityModel(result: CommandResult<"security">): ReportModel {
	return {
		...emptyModel("security"),
		findings: result.findings.map((item) => finding(item, sourceOf(item))),
		skipped: result.notChecked.map((entry) => `not checked: ${entry.rules.join(", ")}: ${entry.reason}`),
	};
}

function sourceOf(item: CommandResult<"security">["findings"][number]): string {
	if (item.scope) return `catalog, ${item.scope}`;

	return item.location?.file.endsWith(".sql") ? "migration" : "code";
}
