import { type Measurement, runBuffers, warmRuns } from "./measurement.ts";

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

export interface MeasuredPair {
	before: Measurement;
	after: Measurement;
}

export interface MeasuredRounds extends MeasuredPair {
	second?: MeasuredPair;
}

export interface ComparedRuns extends MeasuredRounds {
	sameInput: boolean;
}

type TimeShift = "slower" | "faster";

type SettledShift = "drop" | "grow" | "same";

export interface BufferChange {
	before: number;
	after: number;
	shift: SettledShift | "maybe a drop" | "maybe a growth";
	overTwoRounds: boolean;
}

export function regressionOf(compared: ComparedRuns): RegressionKind | undefined {
	return blocksRegression(compared) ?? (timeShift(compared) === "slower" ? "time" : undefined);
}

export function buffersOf({ median }: Measurement): number {
	return runBuffers(median);
}

export function bufferChange({ before, after, second }: MeasuredRounds): BufferChange {
	const first = { before: buffersOf(before), after: buffersOf(after) };
	const shift = shiftOf(first.before, first.after);

	if (!second || !driftsBetweenRuns({ before, after }) || shift === "drop")
		return { ...first, shift, overTwoRounds: false };

	return betweenCandidates(first.after, buffersOf(second.before), buffersOf(second.after));
}

export function returnsSameRows({ before, after }: MeasuredPair): boolean {
	return before.rowCount === after.rowCount && before.resultHash === after.resultHash;
}

function betweenCandidates(earlier: number, before: number, later: number): BufferChange {
	const [shift, other] = [shiftOf(before, earlier), shiftOf(before, later)];
	const settled = { before, after: (earlier + later) / 2, overTwoRounds: true };

	if (shift === other) return { ...settled, shift };

	return { ...settled, shift: [shift, other].includes("grow") ? "maybe a growth" : "maybe a drop" };
}

function shiftOf(before: number, after: number): SettledShift {
	if (buffersDrop(before, after)) return "drop";

	return buffersGrow(before, after) ? "grow" : "same";
}

function driftsBetweenRuns({ before, after }: MeasuredPair): boolean {
	return [before, after].some(({ runs, changes = [] }) => {
		const buffers = runs.map(runBuffers);

		return changes.length > 0 && (runs.length === 1 || Math.max(...buffers) - Math.min(...buffers) >= MIN_BLOCKS);
	});
}

export function buffersDrop(before: number, after: number): boolean {
	return before - after >= MIN_BLOCKS && before - after >= before * MIN_CHANGE;
}

export function buffersGrow(before: number, after: number): boolean {
	return after - before >= MIN_BLOCKS && after > before * (1 + MIN_CHANGE);
}

export function timeShift({ second, ...compared }: ComparedRuns): TimeShift | undefined {
	return second && !isSameWork(compared) ? separation([timesOf(compared), timesOf(second)]) : undefined;
}

export function needsSecondRound(compared: ComparedRuns): boolean {
	const { before, after, shift } = bufferChange(compared);

	if (driftsBetweenRuns(compared) && shift !== "drop") return true;

	if (isSameWork(compared)) return false;

	const suspected = separation([timesOf(compared)]);

	if (suspected === "slower") return blocksRegression(compared) === undefined;

	return suspected === "faster" && after <= before && shift !== "drop";
}

export function warmTimes({ runs }: Measurement): number[] {
	return warmRuns(runs).map(({ executionMs }) => executionMs);
}

function blocksRegression({ before, after, second }: ComparedRuns): RegressionKind | undefined {
	if (bufferChange({ before, after, second }).shift === "grow") return "buffers";

	return tempBlocks(after) > tempBlocks(before) * (1 + SPILL_GROWTH) ? "temp" : undefined;
}

export function tempBlocks({ median }: Measurement): number {
	return median.tempRead + median.tempWritten;
}

function isSameWork({ before, after, sameInput }: ComparedRuns): boolean {
	return sameInput && before.planShape === after.planShape;
}

interface TimedRound {
	before: number[];
	after: number[];
}

function timesOf({ before, after }: MeasuredPair): TimedRound {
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
