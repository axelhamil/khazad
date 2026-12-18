import type { Session } from "@packages/pg/connection";
import type { MeasuredQuery } from "@packages/pg/guard";
import type { Measurement } from "../domain/measurement.ts";
import type { SourceLocation } from "../domain/plan-analysis.ts";
import { decide, type Verdict } from "../domain/verdict.ts";
import { hypotheticalPlans } from "../infrastructure/hypothetical.ts";
import { type MeasureInput, measure } from "../infrastructure/measure.ts";

/** What compare measures against the baseline: a rewrite, indexes, extra setups, or several of them. */
export interface CandidateChange {
	query: MeasuredQuery;
	params?: unknown[];
	indexes: string[];
	setupPaths: string[];
	location?: SourceLocation;
}

/** The hypopg pass of compare: estimated costs before and after, or why it was skipped. */
export interface HypotheticalResult {
	available: boolean;
	costBefore?: number;
	costAfter?: number;
	used?: string[];
	note: string;
}

/** A baseline and a candidate measured, the verdict, and the hypopg pass when the candidate adds indexes. */
export interface Comparison {
	before: Measurement;
	after: Measurement;
	verdict: Verdict;
	hypothetical: HypotheticalResult | undefined;
}

/**
 * Measures the baseline then the candidate in two separate rolled-back transactions and decides keep or
 * reject on buffers (`decide`, the rule it prints): the one comparison compare, drizzle and advise-index share.
 */
export async function measureCandidate(
	session: Session,
	baselineInput: MeasureInput,
	candidateInput: MeasureInput,
): Promise<{ before: Measurement; after: Measurement; verdict: Verdict }> {
	const before = await measure(session, scoped(baselineInput, "baseline"));
	const after = await measure(session, scoped(candidateInput, "candidate"));

	return { before, after, verdict: decide(before, after, candidateInput.indexes.length > 0) };
}

/**
 * `measureCandidate` preceded by the hypopg pass of the candidate's indexes, when it has some.
 */
export async function compareCandidate(
	session: Session,
	baselineInput: MeasureInput,
	candidateInput: MeasureInput,
): Promise<Comparison> {
	const hypothetical = candidateInput.indexes.length > 0 ? await hypotheticalPass(session, candidateInput) : undefined;
	const measured = await measureCandidate(session, baselineInput, candidateInput);

	return { ...measured, hypothetical };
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
