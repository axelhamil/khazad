import { ms, pct } from "@packages/kit/format";
import { type CreatedIndex, type Measurement, runBuffers, warmRuns } from "./measurement.ts";
import { type RowProof, unprovedReason } from "./row-changes.ts";
import { changesText } from "./write-effects.ts";

const MIN_GAIN = 0.1;
const TIME_ONLY_MIN_GAIN = 0.3;
const VISIBLE_MIN_SHARE = 0.5;

export interface Verdict {
	decision: "keep" | "keep (time only)" | "reject" | "reject (noise)";
	rule: string;
	reason: string;
	bufferChange: number;
	timeChange: number;
	vacuumFirst?: string;
}

export function buffersOf(measurement: Measurement): number {
	return runBuffers(measurement.median);
}

function gain(before: number, after: number): number {
	return before === 0 ? 0 : (before - after) / before;
}

function warmTimes(measurement: Measurement): number[] {
	return warmRuns(measurement.runs).map((run) => run.executionMs);
}

function unsetVisibilityMap(after: Measurement): CreatedIndex | undefined {
	return after.indexes.find((index) => index.used && index.indexOnly && index.visibleShare < VISIBLE_MIN_SHARE);
}

interface Gains {
	buffers: number;
	time: number;
	worstCase: number;
	summary: string;
	spread: string;
}

function gainsOf(before: Measurement, after: Measurement): Gains {
	const buffers = gain(buffersOf(before), buffersOf(after));
	const time = gain(before.median.executionMs, after.median.executionMs);
	const fastestBefore = Math.min(...warmTimes(before));
	const slowestAfter = Math.max(...warmTimes(after));
	const summary = `buffers ${pct(-buffers)}, time ${pct(-time)}`;

	return {
		buffers,
		time,
		worstCase: gain(fastestBefore, slowestAfter),
		summary,
		spread: `${summary}; fastest before ${ms(fastestBefore)}, slowest after ${ms(slowestAfter)}`,
	};
}

function resultsDiffer(before: Measurement, after: Measurement, proof: RowProof | undefined): string | undefined {
	if (proof?.changes.status === "fail") return `results differ: ${proof.changes.reason}`;

	if (proof) return unprovedReason(proof);

	const changedBefore = changesText(before.changes ?? []);
	const changedAfter = changesText(after.changes ?? []);

	if (changedBefore !== changedAfter) return `results differ: ${changedBefore} before, ${changedAfter} after`;

	if (before.rowCount !== after.rowCount)
		return `results differ: ${before.rowCount} rows before, ${after.rowCount} after`;

	if (before.resultHash !== after.resultHash) return "results differ: same row count but different rows";

	return undefined;
}

function notConclusive(index: CreatedIndex, gains: Gains): string {
	return `${gains.summary}, not conclusive: an index only scan on ${index.name} could answer the query, but the plan reads the heap, the visibility map of ${index.table} covers ${pct(index.visibleShare)} of its pages (not vacuumed since it was loaded). Run VACUUM (ANALYZE) ${index.table} outside khazad, then measure again`;
}

function verdictOf(gains: Gains, decision: Verdict["decision"], rule: string, reason: string): Verdict {
	return { decision, rule, reason, bufferChange: -gains.buffers, timeChange: -gains.time };
}

export function decide(before: Measurement, after: Measurement, withIndex: boolean, proof?: RowProof): Verdict {
	const gains = gainsOf(before, after);
	const difference = resultsDiffer(before, after, proof);

	if (difference) return verdictOf(gains, "reject", "same results", difference);

	if (withIndex && !after.indexes.some((index) => index.used))
		return verdictOf(gains, "reject", "candidate index used", "the plan does not use the candidate index");

	if (gains.buffers >= MIN_GAIN)
		return verdictOf(gains, "keep", `shared hit + read drop >= ${MIN_GAIN * 100} %`, gains.summary);

	if (gains.buffers >= 0 && gains.worstCase >= TIME_ONLY_MIN_GAIN)
		return verdictOf(
			gains,
			"keep (time only)",
			`slowest warm run after faster than fastest warm run before by >= ${TIME_ONLY_MIN_GAIN * 100} %`,
			gains.spread,
		);

	const unvacuumed = withIndex ? unsetVisibilityMap(after) : undefined;

	if (unvacuumed)
		return {
			...verdictOf(gains, "reject", "visibility map set", notConclusive(unvacuumed, gains)),
			vacuumFirst: unvacuumed.table,
		};

	if (gains.buffers < 0)
		return verdictOf(
			gains,
			"reject",
			"shared hit + read do not grow",
			`buffers grow (${gains.summary}): buffers win over time`,
		);

	return verdictOf(
		gains,
		"reject (noise)",
		`shared hit + read drop under ${MIN_GAIN * 100} % and no time gain beyond run spread`,
		gains.spread,
	);
}
