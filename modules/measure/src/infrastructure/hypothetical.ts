import { type JsonObject, num, str } from "@packages/kit/values";
import type { Session, Tx } from "@packages/pg/connection";
import { indexesUsed } from "../domain/plan-analysis.ts";
import { analyzeTables, endWrites, type MeasureInput, plannedJson, planOf, runSetups } from "./measure.ts";

interface HypotheticalPlan {
	cost: number;
	used: { name: string; ddl: string }[];
}

interface HypotheticalPlans {
	costBefore: number;
	plans: HypotheticalPlan[];
}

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
		await endWrites(tx);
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

async function freshPlan(tx: Tx, { query, params }: MeasureInput): Promise<JsonObject> {
	return planOf(await plannedJson(tx, query, params, (execute) => tx.rows(`EXPLAIN (FORMAT JSON) ${execute}`)));
}
