import { genericWorse } from "./dossier-rules.ts";
import { type Measurement, runBuffers } from "./measurement.ts";
import { type RowProof, unprovedReason } from "./row-changes.ts";
import type { Verdict } from "./verdict.ts";

const REGRESSION_TOLERANCE = 0.1;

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

export interface ScenarioComparison {
	scenario: string;
	before: Measurement;
	after: Measurement;
	afterGeneric: Measurement | undefined;
	verdict: Verdict;
	proof?: RowProof;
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

export function scenarioChecks(comparison: ScenarioComparison): VerifyCheck[] {
	return [sameRows(comparison), noRegression(comparison), genericPlan(comparison)];
}

function sameRows({ scenario, before, after, proof }: ScenarioComparison): VerifyCheck {
	if (proof) return sameChanges(scenario, proof);

	const numbers = { rows_before: before.rowCount, rows_after: after.rowCount };
	const same = before.rowCount === after.rowCount && before.resultHash === after.resultHash;

	return {
		check: "same_rows",
		scenario,
		status: same ? "pass" : "fail",
		reason: same ? "same row count and md5 of the ordered rows" : "the candidate returns other rows",
		numbers,
	};
}

function sameChanges(scenario: string, { changes }: RowProof): VerifyCheck {
	const { status, reason, excluded, numbers } = changes;

	return { check: "same_rows", scenario, status, reason, ...(excluded.length > 0 ? { excluded } : {}), numbers };
}

function noRegression({ scenario, before, after }: ScenarioComparison): VerifyCheck {
	const buffersBefore = runBuffers(before.median);
	const buffersAfter = runBuffers(after.median);
	const grows = buffersAfter > buffersBefore * (1 + REGRESSION_TOLERANCE);
	const tolerance = `${REGRESSION_TOLERANCE * 100} %`;

	return {
		check: "no_regression",
		scenario,
		status: grows ? "fail" : "pass",
		reason: grows
			? `shared hit + read grow by more than ${tolerance} on this scenario`
			: `shared hit + read do not grow by more than ${tolerance}`,
		numbers: { buffers_before: buffersBefore, buffers_after: buffersAfter },
	};
}

function genericPlan({ scenario, after, afterGeneric }: ScenarioComparison): VerifyCheck {
	if (!afterGeneric)
		return {
			check: "generic_plan",
			scenario,
			status: "pass",
			reason: "no $n parameter: the generic plan is the custom plan",
			numbers: {},
		};

	const worse = genericWorse([
		{ scenario, mode: "custom", measurement: after },
		{ scenario, mode: "generic", measurement: afterGeneric },
	]);
	const numbers = { custom_buffers: runBuffers(after.median), generic_buffers: runBuffers(afterGeneric.median) };

	return {
		check: "generic_plan",
		scenario,
		status: worse.length > 0 ? "fail" : "pass",
		reason:
			worse.length > 0
				? "the candidate's generic plan has another shape and reads far more than its custom plan (generic_plan_worse)"
				: "the candidate's generic plan does not read far more than its custom plan",
		numbers,
	};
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
	const unproved = comparisons.flatMap(({ scenario, proof }) => {
		const reason = proof && unprovedReason(proof);

		return reason ? [{ scenario, reason, blocks: proof.changes.status === "inconclusive" }] : [];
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

	const unproved = unprovedRewrite(comparisons);

	if (unproved) return { decision: "reject", reason: unproved };

	const wins = comparisons.filter((comparison) => comparison.verdict.decision === "keep");

	if (wins.length === 0) return { decision: "reject", reason: noWinReason(comparisons) };

	return {
		decision: "keep",
		reason: `wins on ${wins.map((comparison) => comparison.scenario).join(", ")}, no check failed on any scenario`,
	};
}
