import { int, ms, pct } from "@packages/kit/format";
import type { CreatedIndex, Measurement } from "./measurement.ts";
import {
	type BufferChange,
	bufferChange,
	type ComparedRuns,
	type RegressionKind,
	regressionOf,
	tempBlocks,
	timeShift,
	warmTimes,
} from "./regression.ts";
import { type RowProof, unprovedReason } from "./row-changes.ts";
import { type RowOrder, unprovedOrder } from "./row-order.ts";
import { changesText } from "./write-effects.ts";

const VISIBLE_MIN_SHARE = 0.5;

export const OTHER_PLAN =
	"the dead rows left by khazad's own runs make PostgreSQL pick another plan than on your table. VACUUM the table, run khazad explain --write on one side, VACUUM again, then on the other, and compare their first runs";

export interface Verdict {
	decision: "keep" | "keep (time only)" | "reject" | "reject (noise)";
	rule: string;
	reason: string;
	bufferChange: number;
	timeChange: number;
	regression?: RegressionKind;
	vacuumFirst?: string;
}

function gain(before: number, after: number): number {
	return before === 0 ? 0 : (before - after) / before;
}

function unsetVisibilityMap(after: Measurement): CreatedIndex | undefined {
	return after.indexes.find((index) => index.used && index.indexOnly && index.visibleShare < VISIBLE_MIN_SHARE);
}

interface Gains {
	change: BufferChange;
	buffers: number;
	time: number;
	summary: string;
	spread: string;
}

function gainsOf(compared: ComparedRuns): Gains {
	const { before, after } = compared;
	const change = bufferChange(compared);
	const buffers = gain(change.before, change.after);
	const time = gain(before.median.executionMs, after.median.executionMs);
	const times = { before: warmTimes(before), after: warmTimes(after) };
	const rounds = change.overTwoRounds
		? ` over two rounds (${int(change.before)} before, ${int(change.after)} after)`
		: "";
	const summary = `buffers ${pct(-buffers)}${rounds}, time ${pct(-time)}`;

	return {
		change,
		buffers,
		time,
		summary,
		spread: `${summary}; warm runs ${spreadText(times.before)} before, ${spreadText(times.after)} after`,
	};
}

function spreadText(times: number[]): string {
	return `${ms(Math.min(...times))} to ${ms(Math.max(...times))}`;
}

function resultsDiffer({ before, after }: ComparedRuns, { proof, order }: VerdictContext): string | undefined {
	if (proof?.changes.status === "fail") return `results differ: ${proof.changes.reason}`;

	return (proof ? unprovedReason(proof) : otherRows(before, after)) ?? otherOrder(order);
}

function otherOrder(order: RowOrder | undefined): string | undefined {
	return order?.status === "fail" ? `results differ: ${order.reason}` : unprovedOrder(order);
}

function otherRows(before: Measurement, after: Measurement): string | undefined {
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

interface VerdictContext {
	withIndex: boolean;
	proof?: RowProof;
	order?: RowOrder;
}

type Ruling = Pick<Verdict, "decision" | "rule" | "reason" | "vacuumFirst">;

export function decide(compared: ComparedRuns, context: VerdictContext): Verdict {
	const gains = gainsOf(compared);
	const regression = regressionOf(compared);
	const ruling =
		unusable(compared, context) ??
		worse(compared, gains, regression) ??
		better(compared, gains) ??
		unsettled(gains) ??
		notBetter(compared, context, gains);

	return { ...ruling, bufferChange: -gains.buffers, timeChange: -gains.time, regression };
}

function unusable(compared: ComparedRuns, context: VerdictContext): Ruling | undefined {
	const difference = resultsDiffer(compared, context);

	if (difference) return { decision: "reject", rule: "same results", reason: difference };

	if (context.withIndex && !compared.after.indexes.some((index) => index.used))
		return {
			decision: "reject",
			rule: "candidate index used",
			reason: "the plan does not use the candidate index",
		};

	return undefined;
}

function worse(
	{ before, after }: ComparedRuns,
	gains: Gains,
	regression: RegressionKind | undefined,
): Ruling | undefined {
	if (regression === "temp")
		return {
			decision: "reject",
			rule: "no new spill to disk",
			reason: `temp blocks grow from ${tempBlocks(before)} to ${tempBlocks(after)} (${gains.summary}): a sort or a hash no longer fits in work_mem. Read an index in order, sort fewer or narrower rows, or raise work_mem for this statement and measure it as --after-setup`,
		};

	if (regression === "time")
		return {
			decision: "reject",
			rule: "not slower beyond the run spread",
			reason: `slower on every warm run of two rounds (${gains.spread}): the blocks saved cost more CPU`,
		};

	return undefined;
}

function better(compared: ComparedRuns, gains: Gains): Ruling | undefined {
	const { before, after, shift } = gains.change;

	if (shift === "drop")
		return { decision: "keep", rule: "shared hit + read drop >= 10 % and 4 blocks", reason: gains.summary };

	if (after <= before && timeShift(compared) === "faster")
		return {
			decision: "keep (time only)",
			rule: "every warm run of two rounds faster by >= 30 %",
			reason: gains.spread,
		};

	return undefined;
}

function unsettled({ change, summary }: Gains): Ruling | undefined {
	if (change.shift === "other plan")
		return {
			decision: "reject",
			rule: "same plan on every run of a write",
			reason: `${summary}, not conclusive: ${OTHER_PLAN}`,
		};

	if (change.shift !== "maybe a drop" && change.shift !== "maybe a growth") return undefined;

	return {
		decision: "reject",
		rule: "two rounds of a write agree",
		reason: `${summary}, not conclusive: each run leaves dead rows the next one reads, and the baseline differs by more than 10 % from one round of the candidate only. Run again with more runs (--runs 5), or on fewer rows`,
	};
}

function notBetter({ after }: ComparedRuns, { withIndex }: VerdictContext, gains: Gains): Ruling {
	const unvacuumed = withIndex ? unsetVisibilityMap(after) : undefined;

	if (unvacuumed)
		return {
			decision: "reject",
			rule: "visibility map set",
			reason: notConclusive(unvacuumed, gains),
			vacuumFirst: unvacuumed.table,
		};

	if (gains.buffers < 0)
		return {
			decision: "reject",
			rule: "shared hit + read do not grow",
			reason: `buffers grow (${gains.summary}): buffers win over time`,
		};

	return {
		decision: "reject (noise)",
		rule: "shared hit + read drop under 10 % or 4 blocks and no time gain beyond run spread",
		reason: gains.spread,
	};
}
