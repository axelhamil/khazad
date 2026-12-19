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
	untouchedShape?: string;
}

export interface ComparedRuns extends MeasuredRounds {
	sameInput: boolean;
}

type TimeShift = "slower" | "faster";

type SettledShift = "drop" | "grow" | "same";

export interface BufferChange {
	before: number;
	after: number;
	shift: SettledShift | "maybe a drop" | "maybe a growth" | "other plan";
	overTwoRounds: boolean;
}

export function regressionOf(compared: ComparedRuns): RegressionKind | undefined {
	return blocksRegression(compared) ?? (timeShift(compared) === "slower" ? "time" : undefined);
}

export function buffersOf({ median }: Measurement): number {
	return runBuffers(median);
}

export function bufferChange(rounds: MeasuredRounds): BufferChange {
	const { before, after, second } = rounds;
	const first = { before: buffersOf(before), after: buffersOf(after), overTwoRounds: false };
	const shift = shiftOf(first.before, first.after);

	if (changesPlan(rounds)) return { ...first, shift: "other plan" };

	if (!second || !driftsBetweenRuns(rounds) || shift === "drop") return { ...first, shift };

	return betweenCandidates(
		first.after,
		{ before: buffersOf(second.before), after: buffersOf(second.after) },
		rounds.untouchedShape === undefined ? [shift] : [],
	);
}

export function returnsSameRows({ before, after }: MeasuredPair): boolean {
	return before.rowCount === after.rowCount && before.resultHash === after.resultHash;
}

function betweenCandidates(
	earlier: number,
	{ before, after: later }: { before: number; after: number },
	firstShifts: SettledShift[],
): BufferChange {
	const shifts = new Set([shiftOf(before, earlier), shiftOf(before, later), ...firstShifts]);
	const [shift = "same"] = shifts;
	const settled = { before, after: (earlier + later) / 2, overTwoRounds: true };

	if (shifts.size === 1) return { ...settled, shift };

	return { ...settled, shift: shifts.has("grow") ? "maybe a growth" : "maybe a drop" };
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

function changesPlan({ before, after, second, untouchedShape }: MeasuredRounds): boolean {
	if (!driftsBetweenRuns({ before, after })) return false;

	const baseline = [before, second?.before].flatMap((measurement) => measurement?.runShapes ?? []);
	const candidate = [after, second?.after].flatMap((measurement) => measurement?.runShapes ?? []);
	const planned = untouchedShape === undefined ? candidate : [untouchedShape, ...candidate];

	return [baseline, planned].some((shapes) => new Set(shapes).size > 1);
}

export function buffersDrop(before: number, after: number): boolean {
	return before - after >= MIN_BLOCKS && before - after >= before * MIN_CHANGE;
}

export function buffersGrow(before: number, after: number): boolean {
	return after - before >= MIN_BLOCKS && after > before * (1 + MIN_CHANGE);
}

export function timeShift(compared: ComparedRuns): TimeShift | undefined {
	const { second } = compared;

	if (!second || isSameWork(compared) || changesPlan(compared)) return undefined;

	return separation([timesOf(compared), timesOf(second)]);
}

export function needsSecondRound(compared: ComparedRuns): boolean {
	const { before, after, shift } = bufferChange(compared);

	if (shift === "other plan") return false;

	if (driftsBetweenRuns(compared) && shift !== "drop") return true;

	if (isSameWork(compared)) return false;

	const suspected = separation([timesOf(compared)]);

	if (suspected === "slower") return blocksRegression(compared) === undefined;

	return suspected === "faster" && after <= before && shift !== "drop";
}

export function warmTimes({ runs }: Measurement): number[] {
	return warmRuns(runs).map(({ executionMs }) => executionMs);
}

function blocksRegression(compared: ComparedRuns): RegressionKind | undefined {
	const { before, after } = compared;
	const { shift } = bufferChange(compared);

	if (shift === "other plan") return undefined;

	if (shift === "grow") return "buffers";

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
