import { str } from "@packages/kit/values";
import type { Tx } from "@packages/pg/connection";

const CUSTOM_PLANS_FIRST = 5;

export async function switchesToGeneric(tx: Tx, execute: string): Promise<boolean> {
	await tx.rows("SET LOCAL plan_cache_mode = auto");

	for (let execution = 0; execution < CUSTOM_PLANS_FIRST; execution += 1) await planText(tx, execute);

	const next = await planText(tx, execute);

	await tx.rows("SET LOCAL plan_cache_mode = force_generic_plan");

	return next === (await planText(tx, execute));
}

async function planText(tx: Tx, execute: string): Promise<string> {
	const rows = await tx.rows(`EXPLAIN (VERBOSE) ${execute}`);

	return rows.map((row) => str(row, "QUERY PLAN")).join("\n");
}
