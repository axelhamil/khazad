import { describeError } from "@packages/kit/errors";
import type { Session } from "@packages/pg/connection";
import type { DdlRenderer } from "../application/ports/ddl-renderer.port.ts";
import type { IndexCatalog } from "../application/ports/index-catalog.port.ts";
import type {
	AdviceQuery,
	HypotheticalCost,
	IndexMeasurer,
	Verdict,
} from "../application/ports/index-measurer.port.ts";
import { type Candidate, columnUses, generateCandidates } from "../domain/candidates.ts";
import { indexDdl, indexName } from "../domain/index-ddl.ts";

/** The ports the advisor runs on, bound by the app. */
export interface AdviceDeps {
	measurer: IndexMeasurer;
	catalog: IndexCatalog;
	renderers: Record<RenderOrm, DdlRenderer>;
}

/** The ORM a winner is rendered for: its migration SQL and its index line in the repo's schema. */
export type RenderOrm = "drizzle" | "prisma";

/**
 * What to advise on: the query with its params, other params to measure each candidate on too (the cold
 * values of a skewed column), the widest candidate, how many to measure, and the ORM repo when given.
 */
export interface AdviceInput {
	query: AdviceQuery;
	alsoParams: unknown[][];
	maxKeyColumns: number;
	top: number;
	render: { orm: RenderOrm; repo: string; schema: string[] } | undefined;
}

/** The verdict of a candidate on one set of params. */
interface ParamsVerdict {
	params: unknown[];
	verdict: Verdict;
}

/**
 * The advice: the winning index (its DDL, Drizzle or Prisma line, verdict, and with several param sets the
 * params it wins on) when one wins, every candidate measured with its verdict (per param set when there
 * are several), the screening method, and why there is no winner.
 */
export interface AdviceResult {
	winner?: {
		candidate: Candidate;
		ddl: string;
		drizzleLine: string | null;
		prismaLine?: string;
		verdict: Verdict;
		params?: unknown[];
		renderError?: string;
		rollout?: string;
	};
	tried: { ddl: string; verdict: Verdict; scenarios?: ParamsVerdict[] }[];
	method: "hypopg" | "all";
	reason?: string;
}

interface Measured {
	candidate: Candidate;
	ddl: string;
	verdict: Verdict;
	params: unknown[];
	scenarios: ParamsVerdict[];
	indexSizeBytes: number;
}

const NO_WINNER = "no candidate wins";
const MAX_GROWTH_ELSEWHERE = 0.1;
const PARTITIONED_ROLLOUT =
	"partitioned table: CREATE INDEX on the parent cannot run CONCURRENTLY. To avoid the lock in production, CREATE INDEX ON ONLY the parent, CREATE INDEX CONCURRENTLY on each partition, then ALTER INDEX <parent index> ATTACH PARTITION <each partition index>.";

/**
 * Generates btree candidates from the column uses of the query's VERBOSE plan minus what existing indexes cover,
 * screens them (with hypopg: the ones the planner uses on any param set, by their best hypothetical rank; else
 * the generated order), measures the first `top` as real indexes in rolled-back transactions on every param
 * set, and picks the `keep` with the largest buffer drop (ties: fewer key columns, then the smaller index).
 * With several param sets a candidate counts as `keep` on the set it drops most, unless another set's buffers
 * grow by more than MAX_GROWTH_ELSEWHERE (verify's no_regression), then that set's verdict. No `keep`: no winner.
 * A scanned partition counts as its partitioned parent: the index is proposed on the parent, with the
 * rollout note. A renderer failure keeps the measured winner, raw DDL, `renderError` set.
 */
export async function adviseIndex(deps: AdviceDeps, session: Session, input: AdviceInput): Promise<AdviceResult> {
	const { candidates, partitioned } = await candidatesOf(deps, session, input);
	const screening = await screen(deps.measurer, session, input, candidates);
	const measured = await measureEach(deps.measurer, session, input, screening.candidates);
	const tried = measured.map(triedEntry);
	const best = bestKeep(measured);

	if (!best) return { tried, method: screening.method, reason: noWinnerReason(measured) };

	const winner = await rendered(deps.renderers, input, best);
	const rollout = partitioned.has(best.candidate.table) ? PARTITIONED_ROLLOUT : undefined;

	return { winner: rollout ? { ...winner, rollout } : winner, tried, method: screening.method };
}

async function candidatesOf(
	deps: AdviceDeps,
	session: Session,
	input: AdviceInput,
): Promise<{ candidates: Candidate[]; partitioned: Set<string> }> {
	input.query.context.progress.step("reading the plan");

	const planUses = columnUses(await deps.measurer.verbosePlan(session, input.query));
	const roots = await partitionRoots(deps.catalog, session, planUses);
	const uses = planUses.map((use) => ({ ...use, table: roots.get(use.table) ?? use.table }));
	const tables = [...new Set(uses.map((use) => use.table))];
	const existing = tables.length > 0 ? await deps.catalog.list(session, tables) : [];
	const candidates = generateCandidates(uses, existing, { maxKeyColumns: input.maxKeyColumns });

	return { candidates, partitioned: new Set(roots.values()) };
}

async function partitionRoots(
	catalog: IndexCatalog,
	session: Session,
	uses: { table: string }[],
): Promise<Map<string, string>> {
	const tables = [...new Set(uses.map((use) => use.table))];

	if (tables.length === 0) return new Map();

	const roots = await catalog.partitionRoots(session, tables);

	return new Map(roots.map(({ table, root }) => [table, root]));
}

async function screen(
	measurer: IndexMeasurer,
	session: Session,
	input: AdviceInput,
	candidates: Candidate[],
): Promise<{ method: AdviceResult["method"]; candidates: Candidate[] }> {
	input.query.context.progress.step(`screening ${candidates.length} candidates`);

	const rankings: Candidate[][] = [];

	for (const params of paramSets(input)) {
		const hypothetical = await measurer.hypothetical(session, { ...input.query, params }, candidates.map(indexDdl));

		if (hypothetical.method === "unavailable") return { method: "all", candidates: candidates.slice(0, input.top) };

		rankings.push(rankedByCost(candidates, hypothetical.costs));
	}

	return { method: "hypopg", candidates: bestRanks(candidates, rankings).slice(0, input.top) };
}

function paramSets(input: AdviceInput): unknown[][] {
	const sets = [input.query.params, ...input.alsoParams];

	return sets.filter((params, position) => sets.findIndex((other) => sameParams(other, params)) === position);
}

function sameParams(a: unknown[], b: unknown[]): boolean {
	return JSON.stringify(a) === JSON.stringify(b);
}

function rankedByCost(candidates: Candidate[], costs: HypotheticalCost[]): Candidate[] {
	return candidates
		.map((candidate, position) => ({
			candidate,
			position,
			cost: costs.find((cost) => cost.ddl === indexDdl(candidate) && cost.used)?.cost,
		}))
		.flatMap(({ candidate, position, cost }) => (cost === undefined ? [] : [{ candidate, position, cost }]))
		.sort((a, b) => a.cost - b.cost || a.position - b.position)
		.map(({ candidate }) => candidate);
}

function bestRanks(candidates: Candidate[], rankings: Candidate[][]): Candidate[] {
	return candidates
		.map((candidate, position) => ({
			candidate,
			position,
			rank: Math.min(...rankings.map((ranking) => rankOf(ranking, candidate))),
		}))
		.filter(({ rank }) => Number.isFinite(rank))
		.sort((a, b) => a.rank - b.rank || a.position - b.position)
		.map(({ candidate }) => candidate);
}

function rankOf(ranking: Candidate[], candidate: Candidate): number {
	const rank = ranking.indexOf(candidate);

	return rank === -1 ? Number.POSITIVE_INFINITY : rank;
}

async function measureEach(
	measurer: IndexMeasurer,
	session: Session,
	input: AdviceInput,
	candidates: Candidate[],
): Promise<Measured[]> {
	const measured: Measured[] = [];

	for (const [position, candidate] of candidates.entries()) {
		const ddl = indexDdl(candidate);
		const scoped = withinCandidate(input.query, candidate, `${position + 1}/${candidates.length}`);
		const results = await measureOnEach(measurer, session, scoped, ddl, paramSets(input));
		const scenarios = results.map(({ params, verdict }) => ({ params, verdict }));

		measured.push({
			candidate,
			ddl,
			...decisive(scenarios),
			scenarios,
			indexSizeBytes: results[0]?.indexSizeBytes ?? 0,
		});
	}

	return measured;
}

async function measureOnEach(
	measurer: IndexMeasurer,
	session: Session,
	query: AdviceQuery,
	ddl: string,
	sets: unknown[][],
): Promise<(ParamsVerdict & { indexSizeBytes: number })[]> {
	const results: (ParamsVerdict & { indexSizeBytes: number })[] = [];

	for (const params of sets)
		results.push({ params, ...(await measurer.withIndexes(session, { ...query, params }, [ddl])) });

	return results;
}

function decisive(scenarios: ParamsVerdict[]): ParamsVerdict {
	const grown = scenarios.find(({ verdict }) => verdict.bufferChange > MAX_GROWTH_ELSEWHERE);
	const [bestKeepOn] = scenarios
		.filter(({ verdict }) => verdict.decision === "keep")
		.sort((a, b) => a.verdict.bufferChange - b.verdict.bufferChange);
	const [first] = scenarios;

	if (!first) throw new Error("unreachable: a candidate is measured on at least one param set");

	if (grown && bestKeepOn) return grown;

	return bestKeepOn ?? first;
}

function triedEntry(measured: Measured): AdviceResult["tried"][number] {
	const { ddl, verdict, scenarios } = measured;

	return scenarios.length > 1 ? { ddl, verdict, scenarios } : { ddl, verdict };
}

function withinCandidate(query: AdviceQuery, candidate: Candidate, rank: string): AdviceQuery {
	const columns = candidate.columns.map(({ name, order }) => (order === "desc" ? `${name} desc` : name)).join(", ");
	const progress = query.context.progress.within(`candidate ${rank} (${columns})`);

	return { ...query, context: { ...query.context, progress } };
}

function noWinnerReason(measured: Measured[]): string {
	const table = measured.find(({ verdict }) => verdict.vacuumFirst)?.verdict.vacuumFirst;

	if (!table) return NO_WINNER;

	return `${NO_WINNER} yet: the visibility map of ${table} is not set, so an index only scan cannot show its gain; run VACUUM (ANALYZE) ${table} outside khazad and advise again`;
}

function bestKeep(measured: Measured[]): Measured | undefined {
	return measured
		.filter(({ verdict }) => verdict.decision === "keep")
		.sort(
			(a, b) =>
				a.verdict.bufferChange - b.verdict.bufferChange ||
				a.candidate.columns.length - b.candidate.columns.length ||
				a.indexSizeBytes - b.indexSizeBytes,
		)[0];
}

async function rendered(
	renderers: Record<RenderOrm, DdlRenderer>,
	input: AdviceInput,
	best: Measured,
): Promise<NonNullable<AdviceResult["winner"]>> {
	const { candidate } = best;
	const verdict = best.verdict;
	const winsOn = best.scenarios.length > 1 ? { params: best.params } : {};

	if (!input.render) return { candidate, ddl: best.ddl, drizzleLine: null, verdict, ...winsOn };

	const { orm, repo, schema } = input.render;

	try {
		const output = await renderers[orm].render({ repo, schema, candidate, name: indexName(candidate) });

		if (orm === "prisma")
			return {
				candidate,
				ddl: output.ddl,
				drizzleLine: null,
				prismaLine: output.line ?? undefined,
				verdict,
				...winsOn,
			};

		return { candidate, ddl: output.ddl, drizzleLine: output.line, verdict, ...winsOn };
	} catch (error) {
		return { candidate, ddl: best.ddl, drizzleLine: null, verdict, ...winsOn, renderError: describeError(error) };
	}
}
