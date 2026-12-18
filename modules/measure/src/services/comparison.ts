import { rowLocks, tokenize } from "@packages/kit/sql-text";
import type { Session } from "@packages/pg/connection";
import type { MeasuredQuery } from "@packages/pg/guard";
import type { Measurement } from "../domain/measurement.ts";
import type { SourceLocation } from "../domain/plan-analysis.ts";
import { notCompared, type RowProof } from "../domain/row-changes.ts";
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
	const proof = await rowProof(session, baselineInput, candidateInput, changedTables([before, after]));

	return { before, after, proof, verdict: decide(before, after, candidateInput.indexes.length > 0, proof) };
}

async function rowProof(
	session: Session,
	baseline: MeasureInput,
	candidate: MeasureInput,
	tables: string[],
): Promise<RowProof | undefined> {
	const rewrite = isRewrite(baseline, candidate);
	const writes = [baseline, candidate].some(({ query }) => query.effect === "write");

	if (writes && (rewrite || baseline.checkResults)) {
		baseline.progress.step("comparing the changed rows");

		return { rewrite, changes: await compareRowChanges(session, baseline, candidate, tables) };
	}

	return rewrite && !writes ? lockProof(baseline, candidate) : undefined;
}

function isRewrite(baseline: MeasureInput, candidate: MeasureInput): boolean {
	const statementOf = ({ query, params }: MeasureInput) => JSON.stringify([query.text, params]);

	return statementOf(baseline) !== statementOf(candidate);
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
