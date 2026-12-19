import { genericWorse } from "./dossier-rules.ts";
import { type Measurement, runBuffers } from "./measurement.ts";
import {
	type BufferChange,
	bufferChange,
	buffersGrow,
	type MeasuredRounds,
	type RegressionKind,
	returnsSameRows,
	tempBlocks,
} from "./regression.ts";
import { type RowProof, unprovedReason } from "./row-changes.ts";
import { type RowOrder, unprovedOrder } from "./row-order.ts";
import { OTHER_PLAN, type Verdict } from "./verdict.ts";

const REGRESSION_REASONS: Record<RegressionKind, string> = {
	buffers: "shared hit + read grow by more than 10 % and 4 blocks on this scenario",
	temp: "the candidate starts to spill to disk, or spills over 10 % more: avoid the sort or the hash, or raise work_mem with --after-setup",
	time: "the candidate is slower by 30 % or more, on every warm run of two rounds",
};

type CheckStatus = "pass" | "fail" | "inconclusive";

export interface VerifyCheck {
	check: "same_rows" | "no_regression" | "generic_plan" | "write_cost";
	scenario?: string;
	index?: string;
	status: CheckStatus;
	reason: string;
	excluded?: string[];
	numbers: Record<string, number>;
}

export interface ScenarioComparison extends MeasuredRounds {
	scenario: string;
	beforeGeneric: Measurement | undefined;
	afterGeneric: Measurement | undefined;
	verdict: Verdict;
	proof?: RowProof;
	order?: RowOrder;
}

export interface WriteSample {
	walBytes: number;
	walRecords: number;
	buffers: number;
}

export interface WriteSamples {
	insert: WriteSample;
	update: WriteSample | undefined;
}

export type WriteCost =
	| { index: string; table: string; rows: number; without: WriteSamples; with: WriteSamples }
	| { index: string; error: string };

export interface VerifyVerdict {
	decision: "keep" | "reject";
	reason: string;
}

export function scenarioChecks(comparisons: ScenarioComparison[]): VerifyCheck[] {
	const choice = genericChoice(comparisons);

	return comparisons.flatMap((comparison) => [
		sameRows(comparison),
		noRegression(comparison),
		genericPlan(comparison, choice),
	]);
}

export function hasBadGenericPlan(comparisons: ScenarioComparison[]): boolean {
	return genericChoice(comparisons).after && comparisons.some(readsFarMoreGeneric);
}

function sameRows(comparison: ScenarioComparison): VerifyCheck {
	const { scenario, before, after, proof, order } = comparison;
	const rows = proof
		? sameChanges(proof)
		: { ...sameContent(comparison), numbers: { rows_before: before.rowCount, rows_after: after.rowCount } };

	return { check: "same_rows", scenario, ...rows, ...(rows.status === "pass" ? inOrder(rows.reason, order) : {}) };
}

type Outcome = Pick<VerifyCheck, "status" | "reason">;

function sameContent(comparison: ScenarioComparison): Outcome {
	return returnsSameRows(comparison)
		? { status: "pass", reason: "same rows: row count and md5 of the rows sorted as text" }
		: { status: "fail", reason: "the candidate returns other rows" };
}

function sameChanges({ changes }: RowProof): Outcome & Pick<VerifyCheck, "excluded" | "numbers"> {
	const { status, reason, excluded, numbers } = changes;

	return { status, reason, ...(excluded.length > 0 ? { excluded } : {}), numbers };
}

function inOrder(rows: string, order: RowOrder | undefined): Outcome {
	if (!order) return { status: "pass", reason: rows };

	if (order.status === "fail" || order.status === "inconclusive") return { status: order.status, reason: order.reason };

	return { status: "pass", reason: `${rows}; ${order.reason}` };
}

function noRegression(comparison: ScenarioComparison): VerifyCheck {
	const { scenario, before, after, verdict } = comparison;
	const buffers = bufferChange(comparison);

	return {
		check: "no_regression",
		scenario,
		...regressionStatus(verdict.regression, buffers.shift),
		numbers: {
			buffers_before: buffers.before,
			buffers_after: buffers.after,
			temp_before: tempBlocks(before),
			temp_after: tempBlocks(after),
		},
	};
}

function regressionStatus(regression: RegressionKind | undefined, shift: BufferChange["shift"]): Outcome {
	if (regression) return { status: "fail", reason: REGRESSION_REASONS[regression] };

	if (shift === "other plan") return { status: "inconclusive", reason: OTHER_PLAN };

	if (shift === "maybe a growth")
		return {
			status: "inconclusive",
			reason:
				"each run of this write leaves dead rows the next one reads, and only one of the two rounds shows a growth: run again with more runs (--runs 5), or on fewer rows",
		};

	return {
		status: "pass",
		reason:
			"shared hit + read do not grow by more than 10 % and 4 blocks, no new spill, not slower beyond the run spread",
	};
}

interface GenericChoice {
	before: boolean;
	after: boolean;
}

function genericChoice(comparisons: ScenarioComparison[]): GenericChoice {
	return {
		before: comparisons.some(({ beforeGeneric }) => beforeGeneric?.switchesToGeneric),
		after: comparisons.some(({ afterGeneric }) => afterGeneric?.switchesToGeneric),
	};
}

function readsFarMoreGeneric({ scenario, after, afterGeneric }: ScenarioComparison): boolean {
	if (!afterGeneric) return false;

	const picked = { ...afterGeneric, switchesToGeneric: true };

	return (
		genericWorse([
			{ scenario, mode: "custom", measurement: after },
			{ scenario, mode: "generic", measurement: picked },
		]).length > 0
	);
}

function genericPlan(comparison: ScenarioComparison, choice: GenericChoice): VerifyCheck {
	const { scenario, after, beforeGeneric, afterGeneric } = comparison;

	if (!afterGeneric)
		return {
			check: "generic_plan",
			scenario,
			status: "pass",
			reason: "no $n parameter: the generic plan is the custom plan",
			numbers: {},
		};

	return {
		check: "generic_plan",
		scenario,
		...genericStatus(comparison, choice),
		numbers: {
			custom_buffers: runBuffers(after.median),
			generic_buffers: runBuffers(afterGeneric.median),
			...(beforeGeneric ? { baseline_generic_buffers: runBuffers(beforeGeneric.median) } : {}),
		},
	};
}

function genericStatus(comparison: ScenarioComparison, choice: GenericChoice): Outcome {
	if (!readsFarMoreGeneric(comparison))
		return { status: "pass", reason: "the candidate's generic plan does not read far more than its custom plan" };

	if (!choice.after)
		return {
			status: "pass",
			reason:
				"the candidate's generic plan reads far more, but PostgreSQL never picks it: after 5 executions on the values of any scenario it keeps custom plans",
		};

	if (choice.before && !growsGeneric(comparison))
		return {
			status: "pass",
			reason: "the candidate's generic plan reads far more than its custom plan, as the baseline's already does",
		};

	return {
		status: "fail",
		reason:
			"after 5 executions PostgreSQL switches to the candidate's generic plan, which has another shape and reads far more than its custom plan (generic_plan_worse)",
	};
}

function growsGeneric({ beforeGeneric, afterGeneric }: ScenarioComparison): boolean {
	if (!beforeGeneric || !afterGeneric) return true;

	return buffersGrow(runBuffers(beforeGeneric.median), runBuffers(afterGeneric.median));
}

export function writeCostChecks(costs: WriteCost[]): VerifyCheck[] {
	if (costs.length === 0)
		return [
			{
				check: "write_cost",
				status: "pass",
				reason: "no candidate index: index maintenance on writes is unchanged",
				numbers: {},
			},
		];

	return costs.map(writeCostCheck);
}

function writeCostCheck(cost: WriteCost): VerifyCheck {
	if ("error" in cost)
		return {
			check: "write_cost",
			index: cost.index,
			status: "inconclusive",
			reason: `the sample write could not run: ${cost.error}`,
			numbers: {},
		};

	return {
		check: "write_cost",
		index: cost.index,
		status: "pass",
		reason: `index maintenance measured on ${cost.table}: ${cost.rows} rows deleted and reinserted, then their key updated to another value; informs, never rejects`,
		numbers: {
			sample_rows: cost.rows,
			...sampleNumbers("insert", cost.without.insert, cost.with.insert),
			...(cost.without.update && cost.with.update
				? sampleNumbers("update", cost.without.update, cost.with.update)
				: {}),
		},
	};
}

function sampleNumbers(name: string, without: WriteSample, withIndex: WriteSample): Record<string, number> {
	return {
		[`${name}_wal_bytes_without`]: without.walBytes,
		[`${name}_wal_bytes_with`]: withIndex.walBytes,
		[`${name}_extra_wal_bytes`]: withIndex.walBytes - without.walBytes,
		[`${name}_wal_records_without`]: without.walRecords,
		[`${name}_wal_records_with`]: withIndex.walRecords,
		[`${name}_buffers_without`]: without.buffers,
		[`${name}_buffers_with`]: withIndex.buffers,
	};
}

function noWinReason(comparisons: ScenarioComparison[]): string {
	const reason = "no scenario drops shared hit + read by the compare keep rule";
	const table = comparisons.find((comparison) => comparison.verdict.vacuumFirst)?.verdict.vacuumFirst;

	return table
		? `${reason}; not conclusive: the visibility map of ${table} is not set, run VACUUM (ANALYZE) ${table} outside khazad and verify again`
		: reason;
}

function unprovedRewrite(comparisons: ScenarioComparison[]): string | undefined {
	const unproved = comparisons.flatMap(({ scenario, proof, order }) => {
		const changes = proof && unprovedReason(proof);
		const reason = changes ?? unprovedOrder(order);
		const blocks = changes ? proof?.changes.status === "inconclusive" : order?.status === "inconclusive";

		return reason ? [{ scenario, reason, blocks }] : [];
	});
	const decisive = unproved.find(({ blocks }) => blocks);

	if (decisive) return `${decisive.reason} (same_rows on ${decisive.scenario})`;

	return unproved.length === comparisons.length ? unproved[0]?.reason : undefined;
}

export function verifyVerdict(checks: VerifyCheck[], comparisons: ScenarioComparison[]): VerifyVerdict {
	const failed = checks.filter((check) => check.status === "fail");

	if (failed.length > 0)
		return {
			decision: "reject",
			reason: `failed: ${failed.map((check) => `${check.check} (${check.scenario ?? check.index ?? "all"})`).join(", ")}`,
		};

	const unsettled = checks.find(({ check, status }) => check === "no_regression" && status === "inconclusive");

	if (unsettled)
		return {
			decision: "reject",
			reason: `not conclusive: ${unsettled.reason} (no_regression on ${unsettled.scenario})`,
		};

	const unproved = unprovedRewrite(comparisons);

	if (unproved) return { decision: "reject", reason: unproved };

	const wins = comparisons.filter((comparison) => comparison.verdict.decision === "keep");

	if (wins.length === 0) return { decision: "reject", reason: noWinReason(comparisons) };

	return {
		decision: "keep",
		reason: `wins on ${wins.map((comparison) => comparison.scenario).join(", ")}, no check failed on any scenario`,
	};
}
