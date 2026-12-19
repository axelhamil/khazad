import { rowLocks, tokenize } from "@packages/kit/sql-text";
import type { Session } from "@packages/pg/connection";
import type { MeasuredQuery } from "@packages/pg/guard";
import type { Measurement } from "../domain/measurement.ts";
import type { SourceLocation } from "../domain/plan-analysis.ts";
import { type MeasuredPair, type MeasuredRounds, needsSecondRound, returnsSameRows } from "../domain/regression.ts";
import { captureRefusal, notCompared, type RowChanges, type RowProof, unseenReason } from "../domain/row-changes.ts";
import { orderGap, orderingOf, type RowOrder } from "../domain/row-order.ts";
import { decide, type Verdict } from "../domain/verdict.ts";
import { hypotheticalPlans } from "../infrastructure/hypothetical.ts";
import { type MeasureInput, measure, plannedShape } from "../infrastructure/measure.ts";
import { type CandidateInput, compareRowChanges } from "../infrastructure/row-changes.ts";
import { compareRowOrder } from "../infrastructure/row-order.ts";

export interface CandidateChange {
	query: MeasuredQuery;
	params?: unknown[];
	indexes: string[];
	setupPaths: string[];
	location?: SourceLocation;
}

export interface HypotheticalResult {
	available: boolean;
	costBefore?: number;
	costAfter?: number;
	used?: string[];
	note: string;
}

export interface MeasuredCandidate extends MeasuredRounds {
	proof?: RowProof;
	order?: RowOrder;
	verdict: Verdict;
}

interface Comparison extends MeasuredCandidate {
	hypothetical: HypotheticalResult | undefined;
}

interface CandidateSource extends Pick<CandidateInput, "query" | "indexes" | "addedSetups"> {
	params?: unknown[];
}

export function candidateInput(
	baseline: MeasureInput,
	{ query, params = baseline.params, indexes, addedSetups }: CandidateSource,
): CandidateInput {
	return { ...baseline, query, params, indexes, setups: [...baseline.setups, ...addedSetups], addedSetups };
}

export async function measureCandidate(
	session: Session,
	baseline: MeasureInput,
	candidate: CandidateInput,
): Promise<MeasuredCandidate> {
	const untouchedShape = await shapeOnUntouchedTable(session, candidate);
	const first = { ...(await measuredPair(session, baseline, candidate)), untouchedShape };
	const compared = { ...first, sameInput: isSameInput(baseline, candidate) };
	const second = needsSecondRound(compared)
		? await measuredPair(session, secondRound(baseline), secondRound(candidate))
		: undefined;
	const proof = await rowProof(session, baseline, candidate, [first.before, first.after]);
	const order = await rowOrder(session, baseline, candidate, first);
	const verdict = decide({ ...compared, second }, { withIndex: candidate.indexes.length > 0, proof, order });

	return { ...first, second, proof, order, verdict };
}

async function shapeOnUntouchedTable(session: Session, candidate: CandidateInput): Promise<string | undefined> {
	const changesCounters = candidate.indexes.length > 0 || candidate.addedSetups.length > 0;

	return candidate.write && !changesCounters ? plannedShape(session, candidate) : undefined;
}

async function measuredPair(session: Session, baseline: MeasureInput, candidate: MeasureInput): Promise<MeasuredPair> {
	return {
		before: await measure(session, scoped(baseline, "baseline")),
		after: await measure(session, scoped(candidate, "candidate")),
	};
}

function secondRound(input: MeasureInput): MeasureInput {
	return { ...input, checkResults: false, progress: input.progress.within("second round") };
}

async function rowProof(
	session: Session,
	baseline: MeasureInput,
	candidate: CandidateInput,
	measured: Measurement[],
): Promise<RowProof | undefined> {
	const rewrite = isRewrite(baseline, candidate);
	const statesWrite = [baseline, candidate].some(({ query }) => query.effect === "write");
	const otherLock = rewrite && !statesWrite ? lockProof(baseline, candidate) : undefined;

	if (otherLock) return otherLock;

	if (!(rewrite || baseline.checkResults) || !(statesWrite || measured.some(wroteSomething))) return undefined;

	return { rewrite, changes: await provedChanges(session, baseline, candidate, measured) };
}

async function rowOrder(
	session: Session,
	baseline: MeasureInput,
	candidate: MeasureInput,
	measured: MeasuredPair,
): Promise<RowOrder | undefined> {
	const [before, after] = [baseline.query, candidate.query];

	if (!isRewrite(baseline, candidate) || !orderingOf(before.text)) return undefined;

	const write = [before, after].some(({ effect }) => effect === "write");
	const gap = orderGap(before.text, after.text, write);

	if (gap) return { status: "inconclusive", reason: gap };

	if (write || !baseline.checkResults || !returnsSameRows(measured)) return undefined;

	baseline.progress.step("comparing the order of the rows");

	return compareRowOrder(session, baseline, candidate);
}

async function provedChanges(
	session: Session,
	baseline: MeasureInput,
	candidate: CandidateInput,
	measured: Measurement[],
): Promise<RowChanges> {
	const unseen = [...new Set(measured.flatMap(({ unseenWrites = [] }) => unseenWrites))];

	if (unseen.length > 0) return notCompared(unseenReason(unseen));

	const refusal = captureRefusal(measured.map(({ changes = [], rowCount }) => ({ changes, returned: rowCount })));

	if (refusal) return notCompared(refusal);

	baseline.progress.step("comparing the changed rows");

	return compareRowChanges(session, baseline, candidate, changedTables(measured));
}

function wroteSomething({ changes = [], unseenWrites = [] }: Measurement): boolean {
	return changes.length + unseenWrites.length > 0;
}

function isRewrite(baseline: MeasureInput, candidate: MeasureInput): boolean {
	const statementOf = ({ query, params }: MeasureInput) => JSON.stringify([query.text, params]);

	return statementOf(baseline) !== statementOf(candidate);
}

function isSameInput(baseline: MeasureInput, candidate: CandidateInput): boolean {
	return !isRewrite(baseline, candidate) && candidate.addedSetups.length === 0;
}

function lockProof(baseline: MeasureInput, candidate: MeasureInput): RowProof | undefined {
	const [before = "", after = ""] = [baseline, candidate].map(({ query }) => rowLocks(tokenize(query.text)).join(", "));

	if (before === after) return undefined;

	return {
		rewrite: true,
		changes: notCompared(
			`the candidate does not lock rows as the baseline does (${before || "no lock"} before, ${after || "no lock"} after)`,
		),
	};
}

function changedTables(measurements: Measurement[]): string[] {
	return [...new Set(measurements.flatMap(({ changes = [] }) => changes.map(({ table }) => table)))];
}

export async function compareCandidate(
	session: Session,
	baseline: MeasureInput,
	candidate: CandidateInput,
): Promise<Comparison> {
	const hypothetical = candidate.indexes.length > 0 ? await hypotheticalPass(session, candidate) : undefined;
	const measured = await measureCandidate(session, baseline, candidate);

	return { ...measured, hypothetical: hypothetical && withTriggerUse(hypothetical, measured.after) };
}

function withTriggerUse(result: HypotheticalResult, after: Measurement): HypotheticalResult {
	const unseen = after.indexes.some(({ name, used }) => used && !after.indexesUsed.includes(name));

	return unseen
		? { ...result, note: `${result.note}; a trigger or foreign key check uses the real one, which hypopg cannot plan` }
		: result;
}

function scoped(input: MeasureInput, label: string): MeasureInput {
	return { ...input, progress: input.progress.within(label) };
}

async function hypotheticalPass(session: Session, input: MeasureInput): Promise<HypotheticalResult> {
	input.progress.step("hypothetical pass (hypopg)");

	const planned = await hypotheticalPlans(session, input, [input.indexes]);
	const [plan] = planned?.plans ?? [];

	if (!planned || !plan)
		return { available: false, note: "hypopg not installed: skipped the hypothetical pass, real pass only" };

	const used = plan.used.map(({ name }) => name);

	return {
		available: true,
		costBefore: planned.costBefore,
		costAfter: plan.cost,
		used,
		note: used.length > 0 ? "planner picks the hypothetical index" : "planner ignores the hypothetical index",
	};
}
