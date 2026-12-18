import { UsageError } from "@packages/kit/errors";
import type { Session, Tx } from "@packages/pg/connection";
import type { MeasuredQuery } from "@packages/pg/guard";
import type { RunSetup } from "@packages/pg/repo-driver";
import {
	hasBadGenericPlan,
	type ScenarioComparison,
	scenarioChecks,
	type VerifyCheck,
	type VerifyVerdict,
	verifyVerdict,
	writeCostChecks,
} from "../domain/verification.ts";
import { type MeasureInput, measure, withPreparedCatalog } from "../infrastructure/measure.ts";
import { givenScenario, type VerifyScenario, verifyScenarios } from "../infrastructure/param-mapping.ts";
import { measureWriteCosts } from "../infrastructure/write-cost.ts";
import { measureCandidate } from "./comparison.ts";
import { type RefusedScenario, runnableScenarios } from "./derived-scenarios.ts";
import type { MeasureSettings } from "./query-input.ts";

export interface Proposal {
	query: MeasuredQuery;
	params: unknown[] | undefined;
	candidate: { query: MeasuredQuery; indexes: string[]; setups: RunSetup[] };
	tenantColumns: string[];
}

export interface Verification {
	scenarios: VerifyScenario[];
	checks: VerifyCheck[];
	verdict: VerifyVerdict;
}

export async function verifyProposal(
	session: Session,
	settings: MeasureSettings,
	proposal: Proposal,
): Promise<Verification> {
	const derived = await withPreparedCatalog(session, settings, (tx) => scenariosOf(tx, proposal));
	const { scenarios, refused } = await runnableScenarios(session, settings, proposal.query, derived);
	const comparisons: ScenarioComparison[] = [];

	for (const [index, scenario] of scenarios.entries()) {
		const progress = settings.progress.within(`scenario ${scenario.name} ${index + 1}/${scenarios.length}`);

		comparisons.push(await compareScenario(session, { ...settings, progress }, proposal, scenario));
	}

	const judged = hasBadGenericPlan(comparisons)
		? await withBaselineGeneric(session, settings, proposal.query, scenarios, comparisons)
		: comparisons;

	settings.progress.step("write cost");

	const writeCosts = await measureWriteCosts(
		session,
		[...settings.setups, ...proposal.candidate.setups],
		proposal.candidate.indexes,
	);
	const checks = [...scenarioChecks(judged), ...refused.map(refusedCheck), ...writeCostChecks(writeCosts)];

	return { scenarios, checks, verdict: verifyVerdict(checks, judged) };
}

async function withBaselineGeneric(
	session: Session,
	settings: MeasureSettings,
	query: MeasuredQuery,
	scenarios: VerifyScenario[],
	comparisons: ScenarioComparison[],
): Promise<ScenarioComparison[]> {
	if (query.paramCount === 0) return comparisons;

	const judged: ScenarioComparison[] = [];

	for (const [index, comparison] of comparisons.entries()) {
		const progress = settings.progress.within(`scenario ${comparison.scenario}, baseline generic plan`);
		const params = scenarios[index]?.params ?? [];
		const input: MeasureInput = { ...settings, progress, checkResults: false, query, params, mode: "generic" };

		judged.push({ ...comparison, beforeGeneric: await measure(session, input) });
	}

	return judged;
}

function refusedCheck({ name, reason }: RefusedScenario): VerifyCheck {
	return {
		check: "same_rows",
		scenario: name,
		status: "inconclusive",
		reason: `not run: the write fails on the values derived for this scenario (${reason})`,
		numbers: {},
	};
}

async function scenariosOf(tx: Tx, { query, params, tenantColumns }: Proposal): Promise<VerifyScenario[]> {
	if (query.paramCount === 0) return [givenScenario(params ?? [])];

	if (!params) return verifyScenarios(tx, query.text, query.paramCount, tenantColumns);

	const given = givenScenario(params);

	try {
		return [given, ...(await verifyScenarios(tx, query.text, query.paramCount, tenantColumns))];
	} catch (error) {
		if (error instanceof UsageError) return [given];

		throw error;
	}
}

async function compareScenario(
	session: Session,
	settings: MeasureSettings,
	{ query, candidate }: Proposal,
	scenario: VerifyScenario,
): Promise<ScenarioComparison> {
	const baseline: MeasureInput = { ...settings, checkResults: true, query, params: scenario.params, mode: "custom" };
	const candidateInput: MeasureInput = {
		...baseline,
		query: candidate.query,
		indexes: candidate.indexes,
		setups: [...settings.setups, ...candidate.setups],
	};
	const measured = await measureCandidate(session, baseline, candidateInput);
	const afterGeneric =
		candidate.query.paramCount > 0
			? await measure(session, { ...candidateInput, checkResults: false, mode: "generic" })
			: undefined;

	return { scenario: scenario.name, ...measured, beforeGeneric: undefined, afterGeneric };
}
