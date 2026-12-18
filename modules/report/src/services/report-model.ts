import type { Envelope } from "@packages/contract/envelope";
import { type CommandResult, outputSchemas } from "@packages/contract/outputs";
import { SARIF_LEVEL, securitySeverityOf } from "@packages/contract/sarif";
import { storedVerdict } from "@packages/contract/verifier";
import { UsageError } from "@packages/kit/errors";
import type {
	ReportFinding,
	ReportModel,
	ReportPlan,
	ReportProposal,
	ReportStatement,
	ReportVerification,
} from "../domain/report-model.ts";

type ContractFinding = CommandResult<"explain">["custom"]["findings"][number];
type Measurement = CommandResult<"explain">["custom"];
type Compare = CommandResult<"compare">;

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

function planOf({ textPlan, hiddenPlanLines = 0 }: { textPlan: string; hiddenPlanLines?: number }): ReportPlan {
	return { text: textPlan, hiddenLines: hiddenPlanLines };
}

function investigateModel(result: CommandResult<"investigate">): ReportModel {
	const model = emptyModel("investigate");

	for (const statement of result.statements) {
		const label = `Statement ${statement.position}`;

		model.findings.push(...statement.findings.map((item) => finding(item, `${label}, ${item.scenario}`)));
		model.statements.push({
			label,
			query: statement.query,
			plan: statement.measurements[0] ? planOf(statement.measurements[0]) : undefined,
		});
	}

	return model;
}

function measuredStatement(label: string, query: string, measurement: Measurement): ReportStatement {
	return { label, query, plan: planOf(measurement) };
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
		verdict: result.verdict,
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
					verdict: result.winner.verdict,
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
			verdict: item.verdict,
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
		model.statements.push(...part.statements.map((statement) => ({ ...statement, label, query: measured.sql })));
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
	const proposed = result.verdict;
	const verified = storedVerdict(result.verified);

	if (!result.verified) return { proposed, verified, reason: "no sql-verifier verdict attached to this run" };

	if (result.verified.decision === "confirmed") return { proposed, verified, reason: result.verified.reason };

	return { proposed, verified, reason: result.verified.reason, counterexample: result.verified.counterexample };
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
