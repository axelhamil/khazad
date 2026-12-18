import { type JsonObject, num, str } from "@packages/kit/values";
import type { Session, Tx } from "@packages/pg/connection";
import { indexesUsed } from "../domain/plan-analysis.ts";
import {
	analyzeTables,
	deallocateQuery,
	type MeasureInput,
	parseJsonPlan,
	planOf,
	prepareQuery,
	runSetups,
} from "./measure.ts";

interface HypotheticalPlan {
	cost: number;
	used: { name: string; ddl: string }[];
}

/** Planned cost without any hypothetical index, then one plan per index set; undefined without hypopg. */
export interface HypotheticalPlans {
	costBefore: number;
	plans: HypotheticalPlan[];
}

/**
 * With hypopg installed, plans the query (plain EXPLAIN, custom plan, nothing built or executed) once
 * without index, then once per set of hypothetical indexes, each set alone, after the setups and ANALYZE
 * of the input. Proves which index the planner would pick, not the time. Undefined without hypopg.
 * Each plan comes from a fresh PREPARE: a statement without `$n` keeps its cached generic plan, which
 * would never see an index created after it. Hypothetical indexes live on the backend, outside the
 * transaction: a failed set leaves its own (the reset inside the aborted transaction fails), so every
 * call resets first and none ever reaches another call's plans.
 */
export async function hypotheticalPlans(
	session: Session,
	input: MeasureInput,
	indexSets: string[][],
): Promise<HypotheticalPlans | undefined> {
	return session.transaction("write", async (tx) => {
		const installed = await tx.rows("SELECT 1 FROM pg_extension WHERE extname = 'hypopg'");

		if (installed.length === 0) return undefined;

		await tx.rows("SELECT hypopg_reset()");
		await runSetups(tx, input.setups);
		await analyzeTables(tx, input.analyzeTables);
		await tx.rows("SET LOCAL plan_cache_mode = force_custom_plan");

		const costBefore = num(await freshPlan(tx, input), "Total Cost");
		const plans: HypotheticalPlan[] = [];

		for (const ddls of indexSets) plans.push(await hypotheticalPlan(tx, input, ddls));

		return { costBefore, plans };
	});
}

async function hypotheticalPlan(tx: Tx, input: MeasureInput, ddls: string[]): Promise<HypotheticalPlan> {
	try {
		const plan = await planWithIndexes(tx, input, ddls);

		await tx.rows("SELECT hypopg_reset()");

		return plan;
	} catch (error) {
		await tx.rows("SELECT hypopg_reset()").catch(() => undefined);

		throw error;
	}
}

async function planWithIndexes(tx: Tx, input: MeasureInput, ddls: string[]): Promise<HypotheticalPlan> {
	const created: { name: string; ddl: string }[] = [];

	for (const ddl of ddls) {
		const rows = await tx.rows("SELECT indexname FROM hypopg_create_index($1)", [ddl]);

		created.push(...rows.map((row) => ({ name: str(row, "indexname"), ddl })));
	}

	const plan = await freshPlan(tx, input);
	const used = indexesUsed(plan);

	return { cost: num(plan, "Total Cost"), used: created.filter(({ name }) => used.includes(name)) };
}

async function freshPlan(tx: Tx, input: MeasureInput): Promise<JsonObject> {
	const execute = await prepareQuery(tx, input.query, input.params);

	try {
		return planOf(await plainPlan(tx, execute));
	} finally {
		await deallocateQuery(tx);
	}
}

async function plainPlan(tx: Tx, execute: string): Promise<JsonObject> {
	const rows = await tx.rows(`EXPLAIN (FORMAT JSON) ${execute}`);

	return parseJsonPlan(rows[0]?.["QUERY PLAN"]);
}
