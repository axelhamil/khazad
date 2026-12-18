import { describe, expect, mock, test } from "bun:test";
import type { CommandContext } from "@packages/kit/command";
import type { JsonObject } from "@packages/kit/values";
import type { Session } from "@packages/pg/connection";
import type { MeasuredQuery } from "@packages/pg/guard";
import { silentProgress } from "@packages/tui/progress";
import { plainUi } from "@packages/tui/ui";
import type { AdviceQuery, HypotheticalCost, Verdict } from "../application/ports/index-measurer.port.ts";
import type { ExistingIndex } from "../domain/candidates.ts";
import { indexDdl, indexName } from "../domain/index-ddl.ts";
import { type AdviceDeps, type AdviceInput, type AdviceResult, adviseIndex } from "../services/index-advice.ts";

const TENANT_PLAN: JsonObject = {
	Plan: {
		"Node Type": "Limit",
		Plans: [
			{
				"Node Type": "Sort",
				"Sort Key": ["e.created_at DESC"],
				Plans: [
					{
						"Node Type": "Seq Scan",
						"Relation Name": "events",
						Schema: "public",
						Alias: "e",
						Filter: "(e.tenant_id = 7)",
					},
				],
			},
		],
	},
};

const SESSION: Session = {
	capabilities: {
		version: "18.1",
		versionNum: 180001,
		major: 18,
		explainOptions: [],
		expectedButRefused: [],
		buffersImplied: true,
		plannerFeatures: [],
	},
	origin: { url: "postgres://localhost/test", source: "--url" },
	transaction: async () => {
		throw new Error("the use case never opens a transaction itself");
	},
	close: async () => {},
};

const CONTEXT: CommandContext<Session> = {
	connect: async () => SESSION,
	databaseUrl: () => "",
	values: {},
	positionals: [],
	ui: plainUi,
	progress: silentProgress,
	cwd: "/",
};

const QUERY: AdviceQuery = {
	context: CONTEXT,
	query: { text: "SELECT 1", paramCount: 0, effect: "read", line: 1 } satisfies MeasuredQuery,
	params: [],
};

const TENANT = 'CREATE INDEX "khazad_adv_events_tenant_id" ON "public"."events" ("tenant_id")';
const TENANT_CREATED =
	'CREATE INDEX "khazad_adv_events_tenant_id_created_at_desc" ON "public"."events" ("tenant_id", "created_at" DESC)';
const CREATED = 'CREATE INDEX "khazad_adv_events_created_at_desc" ON "public"."events" ("created_at" DESC)';
const CREATED_TENANT =
	'CREATE INDEX "khazad_adv_events_created_at_desc_tenant_id" ON "public"."events" ("created_at" DESC, "tenant_id")';

function verdict(decision: Verdict["decision"], bufferChange: number, regression?: Verdict["regression"]): Verdict {
	return {
		decision,
		rule: decision === "keep" ? "shared hit + read drop >= 10 %" : "shared hit + read do not grow",
		reason: "",
		bufferChange,
		timeChange: 0,
		regression,
	};
}

interface Scenario {
	existing?: ExistingIndex[];
	hypothetical?: HypotheticalCost[];
	measured?: Record<string, { verdict: Verdict; size: number }>;
	byParams?: Record<string, { hypothetical: HypotheticalCost[]; measured: Record<string, Verdict> }>;
	drizzle?: boolean;
	roots?: { table: string; root: string }[];
	renderFails?: boolean;
	foreignKeys?: { table: string; columns: string[] }[];
}

function deps(scenario: Scenario) {
	const withIndexes = async (_session: Session, query: AdviceQuery, ddls: string[]) => {
		const forParams = scenario.byParams?.[JSON.stringify(query.params)]?.measured[ddls[0] ?? ""];
		const result = forParams
			? { verdict: forParams, size: 8192 }
			: (scenario.measured?.[ddls[0] ?? ""] ?? { verdict: verdict("reject (noise)", 0), size: 8192 });

		return { verdict: result.verdict, indexSizeBytes: result.size };
	};
	const render = mock(async () => {
		if (scenario.renderFails) throw new Error("no pgTable for public.events in /s.ts");

		return { ddl: "CREATE INDEX from drizzle-kit;", line: "index(...)" };
	});
	const renderPrisma = mock(async () => ({ ddl: "CREATE INDEX from prisma migrate diff;", line: "@@index([...])" }));
	const dependencies: AdviceDeps = {
		measurer: {
			options: {},
			readQuery: async () => ({ query: QUERY.query, params: [] }),
			verbosePlan: async () => TENANT_PLAN,
			withIndexes,
			unindexedForeignKeys: async () => scenario.foreignKeys ?? [],
			readAlsoParams: () => [],
			hypothetical: async (_session, query, ddls) =>
				scenario.byParams
					? {
							method: "hypopg",
							costs: (scenario.byParams[JSON.stringify(query.params)]?.hypothetical ?? []).filter((cost) =>
								ddls.includes(cost.ddl),
							),
						}
					: scenario.hypothetical
						? { method: "hypopg", costs: scenario.hypothetical.filter((cost) => ddls.includes(cost.ddl)) }
						: { method: "unavailable", costs: [] },
		},
		catalog: {
			list: async () => scenario.existing ?? [],
			partitionRoots: async (_session: Session, tables: string[]) =>
				(scenario.roots ?? []).filter(({ table }) => tables.includes(table)),
		},
		renderers: { drizzle: { render }, prisma: { render: renderPrisma } },
	};

	return { dependencies, render };
}

function input(overrides: { top?: number; render?: AdviceInput["render"]; params?: unknown[][] } = {}): AdviceInput {
	const [params = [], ...alsoParams] = overrides.params ?? [];

	return {
		query: { ...QUERY, params },
		alsoParams,
		maxKeyColumns: 3,
		top: overrides.top ?? 3,
		render: overrides.render,
	};
}

const DRIZZLE_REPO: AdviceInput["render"] = { orm: "drizzle", repo: "/repo", schema: ["/s.ts"] };

function triedDdls({ tried }: AdviceResult): string[] {
	return tried.map(({ ddl }) => ddl);
}

describe("advise-index use case", () => {
	test("with hypopg the candidates the planner uses are ranked by hypothetical cost and cut at top", async () => {
		const { dependencies } = deps({
			hypothetical: [
				{ ddl: TENANT, cost: 900, used: true },
				{ ddl: TENANT_CREATED, cost: 40, used: true },
				{ ddl: CREATED, cost: 300, used: true },
				{ ddl: CREATED_TENANT, cost: 20, used: false },
			],
		});

		const result = await adviseIndex(dependencies, SESSION, input({ top: 2 }));

		expect(result.method).toBe("hypopg");
		expect(triedDdls(result)).toEqual([TENANT_CREATED, CREATED]);
	});

	test("a foreign key a write checks without index is measured first, whatever hypopg screens, unless one covers it", async () => {
		const lines = 'CREATE INDEX "khazad_adv_lines_order_id" ON "public"."lines" ("order_id")';
		const foreignKeys = [{ table: "public.lines", columns: ["order_id"] }];
		const covering: ExistingIndex = {
			name: "lines_order_id_idx",
			table: "public.lines",
			method: "btree",
			keys: [{ column: "order_id", order: "asc" }],
			unique: false,
			partial: undefined,
		};

		const checked = await adviseIndex(deps({ foreignKeys, hypothetical: [] }).dependencies, SESSION, input({ top: 1 }));
		const indexed = deps({ foreignKeys, hypothetical: [], existing: [covering] }).dependencies;

		expect(triedDdls(checked)).toEqual([lines]);
		expect(triedDdls(await adviseIndex(indexed, SESSION, input({ top: 1 })))).toEqual([]);
	});

	test("without hypopg the first top candidates of the generated order are measured, method 'all'", async () => {
		const { dependencies } = deps({});

		const first = await adviseIndex(dependencies, SESSION, input());
		const second = await adviseIndex(dependencies, SESSION, input());

		expect(first.method).toBe("all");
		expect(triedDdls(first)).toEqual([TENANT, TENANT_CREATED, CREATED]);
		expect(second).toEqual(first);
	});

	test("the winner is the keep with the largest buffer drop, rendered as raw DDL without a repo", async () => {
		const { dependencies, render } = deps({
			measured: {
				[TENANT]: { verdict: verdict("keep", -0.6), size: 4000 },
				[TENANT_CREATED]: { verdict: verdict("keep", -0.95), size: 6000 },
				[CREATED]: { verdict: verdict("keep (time only)", -0.99), size: 3000 },
			},
		});

		const result = await adviseIndex(dependencies, SESSION, input());

		expect(result.winner?.ddl).toBe(TENANT_CREATED);
		expect(result.winner?.drizzleLine).toBeNull();
		expect(result.winner?.verdict.decision).toBe("keep");
		expect(triedDdls(result)).toEqual([TENANT, TENANT_CREATED, CREATED]);
		expect(render).not.toHaveBeenCalled();
	});

	test("equal buffer drops: fewer key columns wins, then the smaller index", async () => {
		const fewer = deps({
			measured: {
				[TENANT]: { verdict: verdict("keep", -0.9), size: 9000 },
				[TENANT_CREATED]: { verdict: verdict("keep", -0.9), size: 4000 },
			},
		});
		const smaller = deps({
			measured: {
				[TENANT_CREATED]: { verdict: verdict("keep", -0.9), size: 9000 },
				[CREATED]: { verdict: verdict("keep", -0.9), size: 4000 },
			},
		});

		expect((await adviseIndex(fewer.dependencies, SESSION, input())).winner?.ddl).toBe(TENANT);
		expect((await adviseIndex(smaller.dependencies, SESSION, input())).winner?.ddl).toBe(CREATED);
	});

	test("with a repo the winner's DDL and Drizzle line come from the renderer", async () => {
		const { dependencies, render } = deps({ measured: { [TENANT]: { verdict: verdict("keep", -0.5), size: 1 } } });

		const result = await adviseIndex(dependencies, SESSION, input({ render: DRIZZLE_REPO }));

		expect(result.winner).toMatchObject({ ddl: "CREATE INDEX from drizzle-kit;", drizzleLine: "index(...)" });
		expect(render).toHaveBeenCalledWith({
			repo: "/repo",
			schema: ["/s.ts"],
			candidate: { table: "public.events", columns: [{ name: "tenant_id", order: "asc" }] },
			name: "khazad_adv_events_tenant_id",
		});
	});

	test("with --prisma the winner's line is the Prisma @@index line and the Drizzle line stays null", async () => {
		const { dependencies } = deps({ measured: { [TENANT]: { verdict: verdict("keep", -0.5), size: 1 } } });

		const result = await adviseIndex(
			dependencies,
			SESSION,
			input({ render: { orm: "prisma", repo: "/repo", schema: [] } }),
		);

		expect(result.winner).toMatchObject({
			ddl: "CREATE INDEX from prisma migrate diff;",
			drizzleLine: null,
			prismaLine: "@@index([...])",
		});
	});

	test("a renderer failure keeps the measured winner with its raw DDL, a null Drizzle line and the reason", async () => {
		const { dependencies } = deps({
			measured: { [TENANT]: { verdict: verdict("keep", -0.5), size: 1 } },
			renderFails: true,
		});

		const result = await adviseIndex(dependencies, SESSION, input({ render: DRIZZLE_REPO }));

		expect(result.winner).toMatchObject({
			ddl: TENANT,
			drizzleLine: null,
			renderError: "no pgTable for public.events in /s.ts",
		});
		expect(result.winner?.verdict.decision).toBe("keep");
	});

	test("a scan of a partition proposes the index on the partitioned parent, with the rollout note", async () => {
		const { dependencies } = deps({
			roots: [{ table: "public.events", root: "public.events_parent" }],
			measured: {
				'CREATE INDEX "khazad_adv_events_parent_tenant_id" ON "public"."events_parent" ("tenant_id")': {
					verdict: verdict("keep", -0.5),
					size: 1,
				},
			},
		});

		const result = await adviseIndex(dependencies, SESSION, input());

		expect(result.tried).not.toBeEmpty();
		expect(triedDdls(result).every((ddl) => ddl.includes('"events_parent"'))).toBe(true);
		expect(result.winner?.candidate.table).toBe("public.events_parent");
		expect(result.winner?.rollout).toContain("CONCURRENTLY");
	});

	test("no keep verdict: no winner, reason 'no candidate wins'", async () => {
		const result = await adviseIndex(deps({}).dependencies, SESSION, input());

		expect(result.winner).toBeUndefined();
		expect(result.reason).toBe("no candidate wins");
		expect(result.tried).toHaveLength(3);
	});

	test("a candidate the hot params never use is screened and kept on the cold ones, said in its verdict", async () => {
		const { dependencies } = deps({
			byParams: {
				'["paris"]': { hypothetical: [], measured: { [TENANT]: verdict("reject (noise)", 0.001) } },
				'["lyon"]': {
					hypothetical: [{ ddl: TENANT, cost: 10, used: true }],
					measured: { [TENANT]: verdict("keep", -0.76) },
				},
			},
		});

		const result = await adviseIndex(dependencies, SESSION, input({ params: [["paris"], ["lyon"]] }));

		expect(result.winner).toMatchObject({ ddl: TENANT, params: ["lyon"] });
		expect(result.winner?.verdict.decision).toBe("keep");
		expect(result.tried[0]?.scenarios?.map((scenario) => scenario.params)).toEqual([["paris"], ["lyon"]]);
	});

	test("a keep on the cold params that is a regression on the hot ones is no winner", async () => {
		const { dependencies } = deps({
			byParams: {
				'["paris"]': { hypothetical: [], measured: { [TENANT]: verdict("reject", 0.3, "buffers") } },
				'["lyon"]': {
					hypothetical: [{ ddl: TENANT, cost: 10, used: true }],
					measured: { [TENANT]: verdict("keep", -0.76) },
				},
			},
		});

		const result = await adviseIndex(dependencies, SESSION, input({ params: [["paris"], ["lyon"]] }));

		expect(result.winner).toBeUndefined();
		expect(result.tried[0]?.verdict).toMatchObject({ decision: "reject", bufferChange: 0.3 });
	});

	test("one more block on the other params, 3 to 4, is no regression: the candidate still wins", async () => {
		const { dependencies } = deps({
			byParams: {
				'["paris"]': { hypothetical: [], measured: { [TENANT]: verdict("reject", 0.33) } },
				'["lyon"]': {
					hypothetical: [{ ddl: TENANT, cost: 10, used: true }],
					measured: { [TENANT]: verdict("keep", -0.76) },
				},
			},
		});

		const result = await adviseIndex(dependencies, SESSION, input({ params: [["paris"], ["lyon"]] }));

		expect(result.winner).toMatchObject({ ddl: TENANT, params: ["lyon"] });
	});

	test("a candidate blocked by an unset visibility map: no winner yet, the reason says which VACUUM to run", async () => {
		const blocked = { ...verdict("reject", 0.002), vacuumFirst: "public.events" };
		const { dependencies } = deps({ measured: { [TENANT]: { verdict: blocked, size: 1 } } });

		const result = await adviseIndex(dependencies, SESSION, input());

		expect(result.reason).toContain("run VACUUM (ANALYZE) public.events");
	});

	test("columns already indexed, a reversed index too: nothing generated, nothing measured, no winner", async () => {
		const btree = (name: string, keys: ExistingIndex["keys"]): ExistingIndex => ({
			name,
			table: "public.events",
			method: "btree",
			keys,
			unique: false,
			partial: undefined,
		});
		const existing = [
			btree("events_tenant_created_idx", [
				{ column: "tenant_id", order: "asc" },
				{ column: "created_at", order: "desc" },
			]),
			btree("events_created_tenant_idx", [
				{ column: "created_at", order: "asc" },
				{ column: "tenant_id", order: "desc" },
			]),
		];
		const { dependencies } = deps({ existing, hypothetical: [] });

		const result = await adviseIndex(dependencies, SESSION, input());

		expect(result).toEqual({ tried: [], method: "hypopg", reason: "no candidate wins" });
	});

	test("the planner uses no hypothetical index: nothing measured, no winner", async () => {
		const { dependencies } = deps({
			hypothetical: [TENANT, TENANT_CREATED, CREATED, CREATED_TENANT].map((ddl) => ({ ddl, cost: 10, used: false })),
		});

		const result = await adviseIndex(dependencies, SESSION, input());

		expect(result).toEqual({ tried: [], method: "hypopg", reason: "no candidate wins" });
	});
});

describe("index names", () => {
	test("a name over 63 bytes is cut and ends with a stable hash, two long names stay distinct", () => {
		const long = (suffix: string) => ({
			table: "app.a_very_long_table_name_for_the_events_of_tenants",
			columns: [
				{ name: `tenant_identifier_${suffix}`, order: "asc" as const },
				{ name: "created_at", order: "desc" as const },
			],
		});

		const first = indexName(long("one"));

		expect(new TextEncoder().encode(first).length).toBe(63);
		expect(first).toMatch(/^khazad_adv_a_very_long_table_name_for_the_events_of_te_[0-9a-f]{8}$/);
		expect(indexName(long("one"))).toBe(first);
		expect(indexName(long("two"))).not.toBe(first);
		expect(indexDdl(long("one"))).toBe(
			`CREATE INDEX "${first}" ON "app"."a_very_long_table_name_for_the_events_of_tenants" ("tenant_identifier_one", "created_at" DESC)`,
		);
	});
});
