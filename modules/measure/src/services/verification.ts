import { UsageError } from "@packages/kit/errors";
import type { Session, Tx } from "@packages/pg/connection";
import type { MeasuredQuery } from "@packages/pg/guard";
import {
	type ScenarioComparison,
	scenarioChecks,
	type VerifyCheck,
	type VerifyVerdict,
	verifyVerdict,
	type WriteCost,
	writeCostChecks,
} from "../domain/verification.ts";
import { analyzeTables, type MeasureInput, measure, runSetups, type SetupScript } from "../infrastructure/measure.ts";
import { type VerifyScenario, verifyScenarios } from "../infrastructure/param-mapping.ts";
import { measureWriteCosts } from "../infrastructure/write-cost.ts";
import { measureCandidate } from "./comparison.ts";
import type { MeasureSettings } from "./query-input.ts";

/** A proposed fix: the query, its given params (undefined: from pg_stats only), the candidate, the tenant columns. */
export interface Proposal {
	query: MeasuredQuery;
	params: unknown[] | undefined;
	candidate: { query: MeasuredQuery; indexes: string[]; setups: SetupScript[] };
	tenantColumns: string[];
}

/** What verify found: the scenarios it measured, each comparison, the write costs, the checks and the verdict. */
export interface Verification {
	scenarios: VerifyScenario[];
	comparisons: ScenarioComparison[];
	writeCosts: WriteCost[];
	checks: VerifyCheck[];
	verdict: VerifyVerdict;
}

/**
 * Verifies a proposal: picks the scenarios (given, hot, cold, largest tenant) after the setups and
 * --analyze, compares baseline and candidate on each (custom plans with rows checked, then the
 * candidate's generic plan), measures each candidate index's write cost, then runs the checks.
 */
export async function verifyProposal(
	session: Session,
	settings: MeasureSettings,
	proposal: Proposal,
): Promise<Verification> {
	const scenarios = await proposalScenarios(session, settings, proposal);
	const comparisons: ScenarioComparison[] = [];

	for (const [index, scenario] of scenarios.entries()) {
		const progress = settings.progress.within(`scenario ${scenario.name} ${index + 1}/${scenarios.length}`);

		comparisons.push(await compareScenario(session, { ...settings, progress }, proposal, scenario));
	}

	settings.progress.step("write cost");

	const writeCosts = await measureWriteCosts(
		session,
		[...settings.setups, ...proposal.candidate.setups],
		proposal.candidate.indexes,
	);
	const checks = [...comparisons.flatMap(scenarioChecks), ...writeCostChecks(writeCosts)];

	return { scenarios, comparisons, writeCosts, checks, verdict: verifyVerdict(checks, comparisons) };
}

async function proposalScenarios(
	session: Session,
	settings: MeasureSettings,
	proposal: Proposal,
): Promise<VerifyScenario[]> {
	const { setups, analyzeTables: analyze } = settings;
	const changesCatalog = setups.length > 0 || analyze.length > 0;

	return session.transaction(changesCatalog ? "write" : "read", async (tx) => {
		await runSetups(tx, setups);
		await analyzeTables(tx, analyze);

		return scenariosOf(tx, proposal);
	});
}

async function scenariosOf(tx: Tx, { query, params, tenantColumns }: Proposal): Promise<VerifyScenario[]> {
	if (query.paramCount === 0) return [{ name: "given", params: params ?? [], values: [] }];

	if (!params) return verifyScenarios(tx, query.text, query.paramCount, tenantColumns);

	const given: VerifyScenario = { name: "given", params, values: [] };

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

	return { scenario: scenario.name, ...measured, afterGeneric };
}
