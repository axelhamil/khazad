import { groupQueries } from "@packages/kit/query-groups";
import type { QueryMeasurer } from "../application/ports/query-measurer.port.ts";
import { capturePrisma, type SnippetInput } from "./prisma-capture.ts";

/**
 * Runs a Prisma snippet like `khazad prisma` (record mode, or --run rolled back) and returns each
 * distinct statement it sent, with its first SQL and params and how many times it ran.
 */
export async function capturePrismaStatements(
	measurer: QueryMeasurer,
	input: SnippetInput,
): Promise<{ sql: string; params: unknown[]; count: number }[]> {
	const { captured } = await capturePrisma(measurer, input);

	return groupQueries(captured.queries).map((group) => ({
		sql: group.first.sql,
		params: group.first.params,
		count: group.count,
	}));
}
