import { describeError } from "@packages/kit/errors";
import type { Session } from "@packages/pg/connection";
import type { DdlRenderer } from "../application/ports/ddl-renderer.port.ts";
import type { IndexCatalog } from "../application/ports/index-catalog.port.ts";
import type { AdviceQuery, IndexMeasurer, Verdict } from "../application/ports/index-measurer.port.ts";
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

/** What to advise on: the query, the widest candidate, how many to measure, and the ORM repo when given. */
export interface AdviceInput {
	query: AdviceQuery;
	maxKeyColumns: number;
	top: number;
	render: { orm: RenderOrm; repo: string; schema: string[] } | undefined;
}

/**
 * The advice: the winning index (its DDL, Drizzle or Prisma line and verdict) when one wins, every candidate
 * measured with its verdict, the screening method, and why there is no winner.
 */
export interface AdviceResult {
	winner?: {
		candidate: Candidate;
		ddl: string;
		drizzleLine: string | null;
		prismaLine?: string;
		verdict: Verdict;
		renderError?: string;
		rollout?: string;
	};
	tried: { ddl: string; verdict: Verdict }[];
	method: "hypopg" | "all";
	reason?: string;
}

interface Measured {
	candidate: Candidate;
	ddl: string;
	verdict: Verdict;
	indexSizeBytes: number;
}

const NO_WINNER = "no candidate wins";
const PARTITIONED_ROLLOUT =
	"partitioned table: CREATE INDEX on the parent cannot run CONCURRENTLY. To avoid the lock in production, CREATE INDEX ON ONLY the parent, CREATE INDEX CONCURRENTLY on each partition, then ALTER INDEX <parent index> ATTACH PARTITION <each partition index>.";

/**
 * Generates btree candidates from the column uses of the query's VERBOSE plan minus what existing indexes cover,
 * screens them (with hypopg: the ones the planner uses, by hypothetical cost; else the generated order),
 * measures the first `top` as real indexes in rolled-back transactions, and picks the `keep` with the
 * largest buffer drop (ties: fewer key columns, then the smaller index). No `keep`: no winner.
 * A scanned partition counts as its partitioned parent: the index is proposed on the parent, with the
 * rollout note. A renderer failure keeps the measured winner, raw DDL, `renderError` set.
 */
export async function adviseIndex(deps: AdviceDeps, session: Session, input: AdviceInput): Promise<AdviceResult> {
	const { candidates, partitioned } = await candidatesOf(deps, session, input);
	const screening = await screen(deps.measurer, session, input, candidates);
	const measured = await measureEach(deps.measurer, session, input.query, screening.candidates);
	const tried = measured.map(({ ddl, verdict }) => ({ ddl, verdict }));
	const best = bestKeep(measured);

	if (!best) return { tried, method: screening.method, reason: NO_WINNER };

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

	const hypothetical = await measurer.hypothetical(session, input.query, candidates.map(indexDdl));

	if (hypothetical.method === "unavailable") return { method: "all", candidates: candidates.slice(0, input.top) };

	const ranked = candidates
		.map((candidate, position) => ({
			candidate,
			position,
			cost: hypothetical.costs.find((cost) => cost.ddl === indexDdl(candidate) && cost.used)?.cost,
		}))
		.flatMap(({ candidate, position, cost }) => (cost === undefined ? [] : [{ candidate, position, cost }]))
		.sort((a, b) => a.cost - b.cost || a.position - b.position);

	return { method: "hypopg", candidates: ranked.slice(0, input.top).map(({ candidate }) => candidate) };
}

async function measureEach(
	measurer: IndexMeasurer,
	session: Session,
	query: AdviceQuery,
	candidates: Candidate[],
): Promise<Measured[]> {
	const measured: Measured[] = [];

	for (const [position, candidate] of candidates.entries()) {
		const ddl = indexDdl(candidate);
		const scoped = withinCandidate(query, candidate, `${position + 1}/${candidates.length}`);
		const { verdict, indexSizeBytes } = await measurer.withIndexes(session, scoped, [ddl]);

		measured.push({ candidate, ddl, verdict, indexSizeBytes });
	}

	return measured;
}

function withinCandidate(query: AdviceQuery, candidate: Candidate, rank: string): AdviceQuery {
	const columns = candidate.columns.map(({ name, order }) => (order === "desc" ? `${name} desc` : name)).join(", ");
	const progress = query.context.progress.within(`candidate ${rank} (${columns})`);

	return { ...query, context: { ...query.context, progress } };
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
	const { candidate, verdict } = best;

	if (!input.render) return { candidate, ddl: best.ddl, drizzleLine: null, verdict };

	const { orm, repo, schema } = input.render;

	try {
		const output = await renderers[orm].render({ repo, schema, candidate, name: indexName(candidate) });

		if (orm === "prisma")
			return { candidate, ddl: output.ddl, drizzleLine: null, prismaLine: output.line ?? undefined, verdict };

		return { candidate, ddl: output.ddl, drizzleLine: output.line, verdict };
	} catch (error) {
		return { candidate, ddl: best.ddl, drizzleLine: null, verdict, renderError: describeError(error) };
	}
}
