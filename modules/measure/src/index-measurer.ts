import type { CommandContext, OptionSpec } from "@packages/kit/command";
import type { JsonObject } from "@packages/kit/values";
import type { Session } from "@packages/pg/connection";
import type { MeasuredQuery } from "@packages/pg/guard";
import type { Verdict } from "./domain/verdict.ts";
import { hypotheticalPlans } from "./infrastructure/hypothetical.ts";
import { type MeasureInput, measure, verbosePlan, withPreparedCatalog } from "./infrastructure/measure.ts";
import { candidateInput, measureCandidate } from "./services/comparison.ts";
import {
	MEASURE_OPTIONS,
	measureInput,
	QUERY_SOURCE_OPTIONS,
	readParamSets,
	readParams,
	readQuery,
} from "./services/query-input.ts";

interface IndexMeasureRequest {
	context: CommandContext<Session>;
	query: MeasuredQuery;
	params: unknown[];
}

/**
 * What the index advisor needs from measure, bound by the app to its `IndexMeasurer` port: the query
 * inputs and the other param sets of `--also-params`, the VERBOSE plan of the query (column uses; planned after the setups, never executed), the unindexed foreign keys
 * a write checks (it runs once, rolled back: no plan shows them), a candidate index measured against the baseline with the compare verdict, and hypothetical indexes planned one by one.
 * Contract: every call runs in rolled-back transactions; nothing persists.
 */
export interface IndexMeasurerService {
	readonly options: OptionSpec;
	readQuery(context: CommandContext<Session>): Promise<{ query: MeasuredQuery; params: unknown[] }>;
	readAlsoParams(context: CommandContext<Session>): unknown[][];
	verbosePlan(session: Session, input: IndexMeasureRequest): Promise<JsonObject>;
	unindexedForeignKeys(session: Session, input: IndexMeasureRequest): Promise<{ table: string; columns: string[] }[]>;
	withIndexes(
		session: Session,
		input: IndexMeasureRequest,
		ddls: string[],
	): Promise<{ verdict: Verdict; indexSizeBytes: number }>;
	hypothetical(
		session: Session,
		input: IndexMeasureRequest,
		ddls: string[],
	): Promise<{ method: "hypopg" | "unavailable"; costs: { ddl: string; cost: number; used: boolean }[] }>;
}

/** The measure module's IndexMeasurer, bound by the app to the index advisor's port. */
export const indexMeasurer: IndexMeasurerService = {
	options: { ...QUERY_SOURCE_OPTIONS, ...MEASURE_OPTIONS },
	readQuery: async (context) => ({
		query: await readQuery(context.values, context.cwd),
		params: readParams(context.values),
	}),
	readAlsoParams: (context) => readParamSets(context.values, "also-params"),
	verbosePlan: async (session, input) =>
		withPreparedCatalog(session, inputOf(input), (tx) => verbosePlan(tx, input.query, input.params)),
	unindexedForeignKeys: async (session, input) => {
		if (input.query.effect !== "write") return [];

		const { unindexedChecks } = await measure(session, { ...inputOf(input), checkResults: false, runs: 1 });

		return unindexedChecks.map(({ table, columns }) => ({ table, columns }));
	},
	withIndexes: async (session, input, ddls) => {
		const baseline = inputOf(input);
		const { after, verdict } = await measureCandidate(
			session,
			baseline,
			candidateInput(baseline, { query: baseline.query, indexes: ddls, addedSetups: [] }),
		);

		return {
			verdict,
			indexSizeBytes: after.indexes.reduce((total, index) => total + index.sizeBytes, 0),
		};
	},
	hypothetical: async (session, input, ddls) => {
		const planned = await hypotheticalPlans(
			session,
			inputOf(input),
			ddls.map((ddl) => [ddl]),
		);

		if (!planned) return { method: "unavailable", costs: [] };

		return {
			method: "hypopg",
			costs: ddls.map((ddl, position) => {
				const plan = planned.plans[position];

				return { ddl, cost: plan?.cost ?? Number.POSITIVE_INFINITY, used: plan?.used.length === 1 };
			}),
		};
	},
};

function inputOf(input: IndexMeasureRequest): MeasureInput {
	return measureInput(input.context, input.query, input.params, "custom");
}
