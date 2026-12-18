import { rowLocks, tokenize } from "@packages/kit/sql-text";
import type { Session } from "@packages/pg/connection";
import type { MeasuredQuery } from "@packages/pg/guard";
import type { Measurement, TimedRound } from "../domain/measurement.ts";
import type { SourceLocation } from "../domain/plan-analysis.ts";
import { needsSecondRound, warmTimes } from "../domain/regression.ts";
import { captureRefusal, notCompared, type RowChanges, type RowProof, unseenReason } from "../domain/row-changes.ts";
import { decide, type Verdict } from "../domain/verdict.ts";
import { hypotheticalPlans } from "../infrastructure/hypothetical.ts";
import { type MeasureInput, measure } from "../infrastructure/measure.ts";
import { compareRowChanges } from "../infrastructure/row-changes.ts";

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

export interface MeasuredCandidate {
	before: Measurement;
	after: Measurement;
	proof?: RowProof;
	verdict: Verdict;
}

interface Comparison extends MeasuredCandidate {
	hypothetical: HypotheticalResult | undefined;
}

export async function measureCandidate(
	session: Session,
	baselineInput: MeasureInput,
	candidateInput: MeasureInput,
): Promise<MeasuredCandidate> {
	const before = await measure(session, scoped(baselineInput, "baseline"));
	const after = await measure(session, scoped(candidateInput, "candidate"));
	const proof = await rowProof(session, baselineInput, candidateInput, [before, after]);

	const compared = { before, after, sameInput: isSameInput(baselineInput, candidateInput) };
	const second = needsSecondRound(compared) ? await timeAgain(session, baselineInput, candidateInput) : undefined;
	const verdict = decide({ ...compared, second }, { withIndex: candidateInput.indexes.length > 0, proof });

	return { before, after, proof, verdict };
}

async function timeAgain(session: Session, baseline: MeasureInput, candidate: MeasureInput): Promise<TimedRound> {
	const timed = async (input: MeasureInput, label: string) =>
		warmTimes(await measure(session, scoped({ ...input, checkResults: false }, `${label}, timed again`)));

	return { before: await timed(baseline, "baseline"), after: await timed(candidate, "candidate") };
}

async function rowProof(
	session: Session,
	baseline: MeasureInput,
	candidate: MeasureInput,
	measured: Measurement[],
): Promise<RowProof | undefined> {
	const rewrite = isRewrite(baseline, candidate);
	const statesWrite = [baseline, candidate].some(({ query }) => query.effect === "write");
	const otherLock = rewrite && !statesWrite ? lockProof(baseline, candidate) : undefined;

	if (otherLock) return otherLock;

	if (!(rewrite || baseline.checkResults) || !(statesWrite || measured.some(wroteSomething))) return undefined;

	return { rewrite, changes: await provedChanges(session, baseline, candidate, measured) };
}

async function provedChanges(
	session: Session,
	baseline: MeasureInput,
	candidate: MeasureInput,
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

function isSameInput(baseline: MeasureInput, candidate: MeasureInput): boolean {
	return !isRewrite(baseline, candidate) && baseline.setups.length === candidate.setups.length;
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
	baselineInput: MeasureInput,
	candidateInput: MeasureInput,
): Promise<Comparison> {
	const hypothetical = candidateInput.indexes.length > 0 ? await hypotheticalPass(session, candidateInput) : undefined;
	const measured = await measureCandidate(session, baselineInput, candidateInput);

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
