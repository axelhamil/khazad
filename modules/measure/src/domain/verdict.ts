import { ms, pct } from "@packages/kit/format";
import { type Measurement, runBuffers, warmRuns } from "./measurement.ts";

const MIN_GAIN = 0.1;
const TIME_ONLY_MIN_GAIN = 0.3;

/** Keep or reject decision on a candidate, with the rule that fired and the buffer and time changes behind it. */
export interface Verdict {
	decision: "keep" | "keep (time only)" | "reject" | "reject (noise)";
	rule: string;
	reason: string;
	bufferChange: number;
	timeChange: number;
}

/** Shared hit + read of the warm median run: the reproducible cost of a measurement. */
export function buffersOf(measurement: Measurement): number {
	return runBuffers(measurement.median);
}

function gain(before: number, after: number): number {
	return before === 0 ? 0 : (before - after) / before;
}

function warmTimes(measurement: Measurement): number[] {
	return warmRuns(measurement.runs).map((run) => run.executionMs);
}

/**
 * Decided on buffers, which are reproducible: keep when results match, the candidate index (if any)
 * is used and shared hit + read drop by at least MIN_GAIN. A time-only gain counts only when the
 * slowest warm run after beats the fastest warm run before by TIME_ONLY_MIN_GAIN, else it is noise.
 * Contract: `rule` names the check that decided.
 */
export function decide(before: Measurement, after: Measurement, withIndex: boolean): Verdict {
	const bufferGain = gain(buffersOf(before), buffersOf(after));
	const timeGain = gain(before.median.executionMs, after.median.executionMs);
	const fastestBefore = Math.min(...warmTimes(before));
	const slowestAfter = Math.max(...warmTimes(after));
	const worstCaseGain = gain(fastestBefore, slowestAfter);
	const verdict = (decision: Verdict["decision"], rule: string, reason: string): Verdict => ({
		decision,
		rule,
		reason,
		bufferChange: -bufferGain,
		timeChange: -timeGain,
	});
	const gains = `buffers ${pct(-bufferGain)}, time ${pct(-timeGain)}`;

	if (before.rowCount !== after.rowCount)
		return verdict("reject", "same results", `results differ: ${before.rowCount} rows before, ${after.rowCount} after`);

	if (before.resultHash !== after.resultHash)
		return verdict("reject", "same results", "results differ: same row count but different rows");

	if (withIndex && !after.indexes.some((index) => index.used))
		return verdict("reject", "candidate index used", "the plan does not use the candidate index");

	if (bufferGain >= MIN_GAIN) return verdict("keep", `shared hit + read drop >= ${MIN_GAIN * 100} %`, gains);

	if (bufferGain < 0)
		return verdict("reject", "shared hit + read do not grow", `buffers grow (${gains}): buffers win over time`);

	if (worstCaseGain >= TIME_ONLY_MIN_GAIN)
		return verdict(
			"keep (time only)",
			`slowest warm run after faster than fastest warm run before by >= ${TIME_ONLY_MIN_GAIN * 100} %`,
			`${gains}; fastest before ${ms(fastestBefore)}, slowest after ${ms(slowestAfter)}`,
		);

	return verdict(
		"reject (noise)",
		`shared hit + read drop under ${MIN_GAIN * 100} % and no time gain beyond run spread`,
		`${gains}; fastest before ${ms(fastestBefore)}, slowest after ${ms(slowestAfter)}`,
	);
}
