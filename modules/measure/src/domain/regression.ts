import { type Measurement, runBuffers, type TimedRound, warmRuns } from "./measurement.ts";

const MIN_CHANGE = 0.1;
const MIN_BLOCKS = 4;
const SPILL_GROWTH = 0.1;
const TIME_MARGIN = 0.3;
const TIME_MIN_MS = 1;
const TIME_MIN_WARM_RUNS = 4;

export const VERDICT_THRESHOLDS: readonly [string, number, string][] = [
	["MIN_CHANGE", MIN_CHANGE, "shared hit + read: a drop is a gain, a growth a regression, from this share"],
	["MIN_BLOCKS", MIN_BLOCKS, "and from this many blocks: under it, the depth of an index or one heap page"],
	["SPILL_GROWTH", SPILL_GROWTH, "temp read + written: a regression above this growth, or from 0 to any"],
	["TIME_MARGIN", TIME_MARGIN, "time: every warm run of one side beats every one of the other by this share"],
	["TIME_MIN_MS", TIME_MIN_MS, "and by this many ms"],
	["TIME_MIN_WARM_RUNS", TIME_MIN_WARM_RUNS, "warm runs a side needs before time decides (--runs 5)"],
];

export type RegressionKind = "buffers" | "temp" | "time";

export interface ComparedRuns {
	before: Measurement;
	after: Measurement;
	sameInput: boolean;
	second?: TimedRound;
}

type TimeShift = "slower" | "faster";

export function regressionOf(compared: ComparedRuns): RegressionKind | undefined {
	return blocksRegression(compared) ?? (timeShift(compared) === "slower" ? "time" : undefined);
}

export function buffersDrop(before: number, after: number): boolean {
	return before - after >= MIN_BLOCKS && before - after >= before * MIN_CHANGE;
}

export function buffersGrow(before: number, after: number): boolean {
	return after - before >= MIN_BLOCKS && after > before * (1 + MIN_CHANGE);
}

export function timeShift({ second, ...compared }: ComparedRuns): TimeShift | undefined {
	return second && !isSameWork(compared) ? separation([firstRound(compared), second]) : undefined;
}

export function needsSecondRound(compared: ComparedRuns): boolean {
	if (isSameWork(compared)) return false;

	const suspected = separation([firstRound(compared)]);

	if (suspected === "slower") return blocksRegression(compared) === undefined;

	const [before, after] = [runBuffers(compared.before.median), runBuffers(compared.after.median)];

	return suspected === "faster" && after <= before && !buffersDrop(before, after);
}

export function warmTimes({ runs }: Measurement): number[] {
	return warmRuns(runs).map(({ executionMs }) => executionMs);
}

function blocksRegression({ before, after }: ComparedRuns): RegressionKind | undefined {
	if (buffersGrow(runBuffers(before.median), runBuffers(after.median))) return "buffers";

	return tempBlocks(after) > tempBlocks(before) * (1 + SPILL_GROWTH) ? "temp" : undefined;
}

export function tempBlocks({ median }: Measurement): number {
	return median.tempRead + median.tempWritten;
}

function isSameWork({ before, after, sameInput }: ComparedRuns): boolean {
	return sameInput && before.planShape === after.planShape;
}

function firstRound({ before, after }: ComparedRuns): TimedRound {
	return { before: warmTimes(before), after: warmTimes(after) };
}

function separation(rounds: TimedRound[]): TimeShift | undefined {
	const sampled = rounds.every(({ before, after }) => Math.min(before.length, after.length) >= TIME_MIN_WARM_RUNS);

	if (!sampled) return undefined;

	const before = rounds.flatMap((round) => round.before);
	const after = rounds.flatMap((round) => round.after);

	if (isFarAbove(Math.min(...after), Math.max(...before), Math.max(...before))) return "slower";

	return isFarAbove(Math.min(...before), Math.max(...after), Math.min(...before)) ? "faster" : undefined;
}

function isFarAbove(fastestOfSlow: number, slowestOfFast: number, baseline: number): boolean {
	const distance = fastestOfSlow - slowestOfFast;

	return distance >= TIME_MIN_MS && distance >= baseline * TIME_MARGIN;
}
