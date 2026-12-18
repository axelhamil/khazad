import { z } from "zod";
import { AUTOPILOT_STAGES, StageFailureSchema } from "./autopilot.ts";
import { ConfigSchema } from "./config.ts";
import { RULE_IDS } from "./rule-ids.ts";
import { BaselineSchema } from "./state.ts";
import { StatsSnapshotSchema } from "./stats-snapshot.ts";
import { UNVERIFIED, VerifierVerdictSchema } from "./verifier.ts";

const nullableNumber = z.number().nullable();

const SettingRowSchema = z
	.strictObject({ name: z.string(), value: z.string(), source: z.string() })
	.meta({ id: "SettingRow" });

const ExtensionRowSchema = z
	.strictObject({ name: z.string(), available: z.string().nullable(), installed: z.string().nullable() })
	.meta({ id: "ExtensionRow" });

const TopTableRowSchema = z
	.strictObject({
		table_name: z.string(),
		total_bytes: z.number(),
		reltuples: z.number(),
		pages: z.number(),
		dead_ratio: nullableNumber,
		analyze_age: nullableNumber.describe("seconds since the last (auto)analyze, null when never analyzed"),
		vacuum_age: nullableNumber.describe("seconds since the last (auto)vacuum, null when never vacuumed"),
		hot_ratio: nullableNumber,
		seq_scan: z.number(),
		idx_scan: z.number(),
	})
	.meta({ id: "TopTableRow" });

const StatsRelationRowSchema = z
	.strictObject({
		oid: z.number(),
		schema: z.string(),
		name: z.string(),
		reltuples: z.number(),
		pages: z.number(),
		total_bytes: z.number(),
	})
	.meta({ id: "StatsRelationRow" });

const StatsIndexRowSchema = z
	.strictObject({
		name: z.string(),
		definition: z.string(),
		size: z.number(),
		idx_scan: z.number(),
		valid: z.boolean(),
		is_unique: z.boolean(),
		predicate: z.string().nullable(),
	})
	.meta({ id: "StatsIndexRow" });

const ColumnStatsRowSchema = z
	.strictObject({
		column_name: z.string(),
		null_frac: z.number(),
		n_distinct: z.number(),
		mcv: z.array(z.string().nullable()).nullable().describe("top most common values as text"),
		mcf: z.array(z.number()).nullable().describe("frequencies of mcv, same order"),
		correlation: nullableNumber,
		avg_width: z.number(),
	})
	.meta({ id: "ColumnStatsRow" });

const ExtendedStatsRowSchema = z
	.strictObject({ name: z.string(), definition: z.string() })
	.meta({ id: "ExtendedStatsRow" });

const CounterAgeRowSchema = z.strictObject({ age: z.number(), since_start: z.boolean() }).meta({ id: "CounterAgeRow" });

const indexRowShape = { index_name: z.string(), table_name: z.string(), size: z.number(), definition: z.string() };

const UnusedIndexRowSchema = z.strictObject(indexRowShape).meta({ id: "UnusedIndexRow" });

const DuplicateIndexRowSchema = z
	.strictObject({ ...indexRowShape, duplicate_of: z.string() })
	.meta({ id: "DuplicateIndexRow" });

const RedundantIndexRowSchema = z
	.strictObject({ ...indexRowShape, covered_by: z.string(), schema_name: z.string() })
	.meta({ id: "RedundantIndexRow" });

const InvalidIndexRowSchema = z
	.strictObject({ index_name: z.string(), table_name: z.string(), definition: z.string() })
	.meta({ id: "InvalidIndexRow" });

const UnindexedForeignKeyRowSchema = z
	.strictObject({ constraint_name: z.string(), table_name: z.string(), columns: z.string(), referenced: z.string() })
	.meta({ id: "UnindexedForeignKeyRow" });

const DeadTableRowSchema = z
	.strictObject({
		table_name: z.string(),
		live: z.number(),
		dead: z.number(),
		dead_ratio: nullableNumber,
		never_analyzed: z.boolean(),
		vacuum_age: nullableNumber,
	})
	.meta({ id: "DeadTableRow" });

const CacheHitRowSchema = z
	.strictObject({ table_name: z.string(), size: z.number(), hit_ratio: nullableNumber, reads: z.number() })
	.meta({ id: "CacheHitRow" });

const SequenceRowSchema = z
	.strictObject({
		sequence_name: z.string(),
		data_type: z.string(),
		last_value: z.number(),
		max_value: z.number(),
		used_ratio: z.number(),
	})
	.meta({ id: "SequenceRow" });

const HotTableRowSchema = z
	.strictObject({ table_name: z.string(), updates: z.number(), hot_ratio: z.number() })
	.meta({ id: "HotTableRow" });

/** Where a query sits in the code: the file (as given, or relative to the working directory) and its 1-based line. */
const LocationSchema = z.strictObject({ file: z.string(), line: z.number().int() }).meta({ id: "Location" });

const StatementRowSchema = z
	.strictObject({
		calls: z.number(),
		total_ms: z.number(),
		mean_ms: z.number(),
		max_ms: z.number(),
		rows_per_call: nullableNumber,
		shared_hit: z.number(),
		shared_read: z.number(),
		temp_blocks: z.number(),
		query: z.string().nullable(),
		tags: z.record(z.string(), z.string()).optional(),
	})
	.meta({ id: "StatementRow" });

const RunMetricsSchema = z
	.object({
		executionMs: z.number(),
		planningMs: z.number(),
		sharedHit: z.number(),
		sharedRead: z.number(),
		sharedDirtied: z.number(),
		sharedWritten: z.number(),
		tempRead: z.number(),
		tempWritten: z.number(),
		jitMs: z.number().optional(),
		serializeMs: z.number().optional(),
		serializeKb: z.number().optional(),
		triggerBuffers: z
			.number()
			.optional()
			.describe("writes only: blocks read by AFTER triggers and foreign key checks, in no plan node"),
		walRecords: z.number().optional(),
		walBytes: z.number().optional(),
		walFpi: z.number().optional().describe("full page images: they depend on checkpoints, not on the query"),
		rows: z.number(),
	})
	.meta({ id: "RunMetrics" });

/**
 * One finding on a plan, a table or a statement, shared by `explain`, `compare`, `investigate` and
 * `drizzle`. `path` is the child-index path of the plan node ("" for query, table and statement
 * findings), `buffers` its shared hit + read, `location` the source line when known.
 */
export const FindingSchema = z
	.object({
		rule: z.enum(RULE_IDS),
		node: z.string(),
		path: z.string(),
		costMs: z.number(),
		buffers: z.number(),
		numbers: z.record(z.string(), z.number()),
		hint: z.string(),
		location: LocationSchema.optional(),
		fingerprint: z.string().optional().describe("stable id of the finding, see docs/state.md"),
		statement: z.string().optional().describe("fingerprint of the statement the finding was measured on"),
	})
	.meta({ id: "Finding" });

/**
 * One schema health finding of `audit`: a `Finding` whose `node` is the index, constraint or table it
 * names, `numbers` its evidence (size, counters age), and `fix` the Drizzle schema change, never SQL for an index.
 */
export const AuditFindingSchema = FindingSchema.extend({ fix: z.string().optional() }).meta({ id: "AuditFinding" });

/** Keep or reject decision of `compare`, with the rule that decided and the relative buffer and time changes. */
export const VerdictSchema = z
	.object({
		decision: z.enum(["keep", "keep (time only)", "reject", "reject (noise)"]),
		rule: z.string(),
		reason: z.string(),
		bufferChange: z.number(),
		timeChange: z.number(),
		regression: z
			.enum(["buffers", "temp", "time"])
			.optional()
			.describe(
				"what the candidate makes worse: shared hit + read (10 % and 4 blocks), a spill to disk, or every warm run of two rounds slower by 30 %",
			),
		vacuumFirst: z
			.string()
			.optional()
			.describe(
				"table to VACUUM (ANALYZE) before measuring again: the candidate could answer by an index only scan, but the table's visibility map is not set",
			),
	})
	.meta({ id: "Verdict" });

const MeasurementSchema = z
	.object({
		mode: z.enum(["custom", "generic"]),
		explainOptions: z.array(z.string()),
		cold: RunMetricsSchema.describe("the first run, apart from the median; khazad drops no cache before it"),
		median: RunMetricsSchema,
		runs: z.array(RunMetricsSchema),
		findings: z.array(FindingSchema),
		plan: z.record(z.string(), z.unknown()).optional().describe("raw EXPLAIN JSON plan, only with --full"),
		planShape: z.string(),
		textPlan: z.string(),
		hiddenPlanLines: z.number(),
		rowCount: z.number().describe("rows the statement returns: 0 for a write without RETURNING"),
		changes: z
			.array(
				z.strictObject({
					table: z.string(),
					inserted: z.number(),
					updated: z.number(),
					deleted: z.number(),
					hotUpdated: z.number().describe("updates that touched no index"),
				}),
			)
			.optional()
			.describe("writes only: rows one run changes per table, triggers and cascades included"),
		resultHash: z.string().optional(),
		genericShape: z.string().optional(),
		switchesToGeneric: z
			.boolean()
			.optional()
			.describe(
				"generic mode only: PostgreSQL itself picks the generic plan after 5 executions on these parameters (plan_cache_mode auto)",
			),
		indexes: z.array(
			z.strictObject({
				name: z.string(),
				ddl: z.string(),
				sizeBytes: z.number(),
				used: z.boolean(),
				table: z.string(),
				visibleShare: z.number().describe("relallvisible / relpages of the table, 1 when it has no page"),
				indexOnly: z
					.boolean()
					.describe("an index only scan on it can answer the query (planned with the other scans disabled)"),
			}),
		),
		indexesUsed: z.array(z.string()),
	})
	.meta({ id: "Measurement" });

const ExplainOutputSchema = z
	.object({
		query: z.string(),
		params: z.array(z.unknown()),
		custom: MeasurementSchema,
		generic: MeasurementSchema.optional(),
		genericPlanDiffers: z.boolean().optional(),
	})
	.meta({ id: "ExplainOutput" });

const CompareOutputSchema = z
	.object({
		query: z.string(),
		candidateQuery: z.string(),
		params: z.array(z.unknown()),
		hypothetical: z
			.object({
				available: z.boolean(),
				costBefore: z.number().optional(),
				costAfter: z.number().optional(),
				used: z.array(z.string()).optional(),
				note: z.string(),
			})
			.optional(),
		before: MeasurementSchema,
		after: MeasurementSchema,
		rowChanges: z
			.object({
				status: z.enum(["pass", "fail", "inconclusive"]),
				reason: z.string(),
				excluded: z.array(z.string()).describe("columns left out because they vary on every run of both sides"),
				numbers: z.record(z.string(), z.number()),
			})
			.optional()
			.describe("writes: whether both sides change the same rows to the same content"),
		verdict: VerdictSchema,
	})
	.meta({ id: "CompareOutput" });

const ImageRefSchema = z
	.object({
		file: z.string(),
		image: z.string(),
		tag: z.string(),
		major: z.number().optional(),
	})
	.meta({ id: "ImageRef" });

const ProbeOutputSchema = z.strictObject({
	server: z.strictObject({
		version: z.string(),
		versionNum: z.number(),
		major: z.number(),
		explainOptions: z.array(z.string()),
		expectedButRefused: z.array(z.string()),
		buffersImplied: z.boolean(),
		plannerFeatures: z.array(z.strictObject({ since: z.number(), feature: z.string(), consequence: z.string() })),
	}),
	repo: z.string().optional(),
	images: z.array(ImageRefSchema),
	mismatches: z.array(ImageRefSchema),
	settings: z.array(SettingRowSchema),
	extensions: z.array(ExtensionRowSchema),
	tables: z.array(TopTableRowSchema),
});

const StatsOutputSchema = z.strictObject({
	table: z.string(),
	rows: StatsRelationRowSchema,
	indexes: z.array(StatsIndexRowSchema),
	columns: z.array(ColumnStatsRowSchema),
	extended: z.array(ExtendedStatsRowSchema),
});

/**
 * One finding of `audit --security`: a `Finding` whose `node` names the catalog object (role, table,
 * function, schema, extension, column), with `scope` saying whether it follows the migrations to prod
 * (`schema`) or is a fact of this server to check on prod by hand (`environment`).
 */
export const SecurityFindingSchema = FindingSchema.extend({ scope: z.enum(["schema", "environment"]) }).meta({
	id: "SecurityFinding",
});

const SecurityAuditSchema = z
	.strictObject({
		appRole: z.string().nullable().describe("role the role rules were checked for, null when none was given"),
		findings: z.array(SecurityFindingSchema),
		notChecked: z
			.array(z.strictObject({ rules: z.array(z.enum(RULE_IDS)), reason: z.string() }))
			.describe("rules left unchecked, never a silent pass: missing app role or unreadable catalog"),
	})
	.meta({ id: "SecurityAudit" });

const AuditOutputSchema = z.strictObject({
	countersSince: CounterAgeRowSchema,
	unused: z.array(UnusedIndexRowSchema),
	duplicates: z.array(DuplicateIndexRowSchema),
	redundant: z.array(RedundantIndexRowSchema),
	invalid: z.array(InvalidIndexRowSchema),
	unindexedForeignKeys: z.array(UnindexedForeignKeyRowSchema),
	deadOrUnanalyzed: z.array(DeadTableRowSchema),
	lowCacheHit: z.array(CacheHitRowSchema),
	sequences: z.array(SequenceRowSchema),
	lowHot: z.array(HotTableRowSchema),
	findings: z.array(AuditFindingSchema).optional(),
	security: SecurityAuditSchema.optional().describe("only with --security"),
});

const StatementsOutputSchema = z.strictObject({
	available: z.boolean(),
	message: z.string(),
	resetAgeSeconds: z.number().optional(),
	rows: z.array(StatementRowSchema),
});

const DrizzleInfoSchema = z
	.object({ version: z.string(), driver: z.string(), mode: z.enum(["build", "run"]) })
	.meta({ id: "DrizzleInfo" });

const QueryGroupSchema = z
	.object({ sql: z.string(), count: z.number(), params: z.array(z.unknown()), location: LocationSchema.optional() })
	.meta({ id: "QueryGroup" });

const ScaledStatementSchema = z
	.object({
		fingerprint: z.string(),
		sql: z.string(),
		counts: z.array(z.number()).describe("calls per scale, in the order of --scale-setup"),
		location: LocationSchema.optional(),
	})
	.meta({ id: "ScaledStatement" });

const MeasuredStatementSchema = z.union([
	z.strictObject({ sql: z.string(), explain: ExplainOutputSchema }),
	z.strictObject({ sql: z.string(), compare: CompareOutputSchema }),
	z.strictObject({ sql: z.string(), skipped: z.string() }),
]);

const DrizzleOutputSchema = z.union([
	z.strictObject({
		drizzle: DrizzleInfoSchema,
		captured: z.number(),
		groups: z.array(QueryGroupSchema),
		measurements: z.array(MeasuredStatementSchema),
	}),
	CompareOutputSchema,
	z.strictObject({
		drizzle: DrizzleInfoSchema,
		groups: z.array(QueryGroupSchema),
		scales: z.array(z.string()).optional().describe("the --scale-setup scripts, smallest data first"),
		scaling: z
			.array(ScaledStatementSchema)
			.optional()
			.describe("with --scale-setup: every statement and its count per scale"),
		findings: z.array(FindingSchema).optional().describe("with --scale-setup: n_plus_one_scaling findings"),
	}),
]);

const PrismaInfoSchema = z
	.object({ version: z.string(), generator: z.string(), mode: z.enum(["record", "run"]) })
	.meta({ id: "PrismaInfo" });

const PrismaOutputSchema = z.union([
	z.strictObject({
		prisma: PrismaInfoSchema,
		captured: z.number(),
		groups: z.array(QueryGroupSchema),
		measurements: z.array(MeasuredStatementSchema),
	}),
	z.strictObject({ prisma: PrismaInfoSchema, groups: z.array(QueryGroupSchema) }),
]);

const InstalledPackageSchema = z
	.strictObject({ version: z.string(), path: z.string() })
	.meta({ id: "InstalledPackage" });

const NotCheckedSchema = z
	.strictObject({ rules: z.array(z.enum(RULE_IDS)), reason: z.string() })
	.meta({ id: "NotChecked" });

const SecurityOutputSchema = z.strictObject({
	repo: z.string(),
	drizzleOrm: InstalledPackageSchema.nullable().describe("the drizzle-orm the repo resolves, null when not installed"),
	typescript: InstalledPackageSchema.nullable().describe(
		"the repo's typescript that parsed the code, null when absent",
	),
	files: z.number().int().describe("source files scanned"),
	findings: z
		.array(FindingSchema.extend({ scope: SecurityFindingSchema.shape.scope.optional() }))
		.describe("every finding: code, migrations and catalog; a catalog finding carries its scope"),
	migrations: z
		.strictObject({ dir: z.string(), files: z.number().int() })
		.optional()
		.describe("the drizzle-kit folder linted, absent when none was found"),
	catalog: z
		.strictObject({ appRole: z.string().nullable() })
		.optional()
		.describe("the catalog was read, absent with --offline"),
	notChecked: z
		.array(NotCheckedSchema)
		.describe(
			"rules left unchecked, never a silent pass: no typescript or drizzle-orm, no migrations, --offline, no app role",
		),
});

const DrizzleEnvOutputSchema = z.strictObject({
	drizzleOrm: InstalledPackageSchema.extend({ line: z.string() }),
	drizzleKit: InstalledPackageSchema.optional(),
	driver: z.strictObject({
		name: z.enum(["node-postgres", "postgres-js", "bun-sql"]),
		package: z.string(),
		version: z.string(),
	}),
	configs: z.array(
		z.strictObject({
			path: z.string(),
			dialect: z.string().optional(),
			schema: z.string().optional(),
			out: z.string().optional(),
			casing: z.string().optional(),
			migrationsTable: z.string().optional(),
			migrationsSchema: z.string().optional(),
		}),
	),
	migrations: z.strictObject({
		dir: z.string(),
		format: z.enum(["journal", "folders", "none", "missing"]),
		count: z.number(),
		latest: z.string().optional(),
	}),
	relations: z.strictObject({ defineRelations: z.number(), relations: z.number(), api: z.string() }),
	capabilities: z.strictObject({
		indexMethods: z.record(z.string(), z.boolean()),
		migratorTransaction: z.enum(["one transaction for all pending migrations", "not wrapped", "unknown"]),
		kitApi: z.strictObject({ generateDrizzleJson: z.boolean(), generateMigration: z.boolean() }).optional(),
	}),
	docs: z.array(z.string()),
});

const PrismaEnvOutputSchema = z.strictObject({
	client: InstalledPackageSchema,
	cli: InstalledPackageSchema.optional(),
	adapter: InstalledPackageSchema.optional().describe("@prisma/adapter-pg, which prisma --run needs"),
	pg: InstalledPackageSchema.optional(),
	provider: z.string().nullable(),
	schema: z.strictObject({
		path: z.string(),
		config: z.string().nullable(),
		files: z.number(),
		models: z.number(),
	}),
	generator: z.strictObject({ provider: z.string(), output: z.string().nullable(), client: z.string() }),
	migrations: z.strictObject({ dir: z.string(), count: z.number(), latest: z.string().optional() }),
	run: z.strictObject({ supported: z.boolean(), reason: z.string() }),
});

const DrizzleDdlOutputSchema = z.strictObject({
	drizzleKit: InstalledPackageSchema,
	casing: z.string().nullable(),
	statements: z.array(z.string()),
	warnings: z.array(z.string()),
});

const SpreadSchema = z
	.object({ cold: z.number().describe("the first run"), median: z.number(), min: z.number(), max: z.number() })
	.meta({ id: "Spread" });

const InvestigatedStatementSchema = z.strictObject({
	position: z.number(),
	calls: z.number(),
	query: z.string(),
	paramSource: z.string(),
	scenarios: z.array(
		z.strictObject({
			name: z.enum(["hot", "cold", "rare", "given"]),
			params: z.array(z.unknown()),
			values: z.array(
				z.strictObject({
					param: z.number(),
					column: z.string(),
					type: z.string(),
					operator: z.string(),
					value: z.unknown(),
					rule: z.string(),
				}),
			),
		}),
	),
	tables: z.array(
		z.strictObject({
			name: z.string(),
			schema: z.string(),
			table: z.string(),
			oid: z.number(),
			rows: z.number(),
			pages: z.number(),
			currentPages: z.number().optional(),
			liveRows: z.number().optional(),
			vacuumedSinceAnalyze: z.boolean().optional(),
			totalBytes: z.number(),
			analyzeAge: z.number().optional(),
			autoanalyzeAge: z.number().optional(),
			hasStats: z.boolean(),
			modifiedSinceAnalyze: z.number(),
			stale: z.boolean(),
			writesPerHour: z.number().optional(),
			hotRatio: z.number().optional(),
			small: z.boolean(),
		}),
	),
	indexes: z.array(
		z.strictObject({
			table: z.string(),
			name: z.string(),
			columns: z.array(z.string()),
			predicate: z.string().optional(),
			unique: z.boolean(),
			primary: z.boolean(),
			valid: z.boolean(),
			method: z.string(),
			sizeBytes: z.number(),
			idxScan: z.number(),
			coveredBy: z.array(z.string()),
			usedBy: z.array(z.string()),
		}),
	),
	statistics: z.strictObject({
		columns: z.array(
			z.strictObject({
				table: z.string(),
				column: z.string(),
				nullFrac: z.number().optional(),
				nDistinct: z.number().optional(),
				correlation: z.number().optional(),
				mostCommon: z.array(z.strictObject({ value: z.string(), freq: z.number() })),
			}),
		),
		extended: z.array(z.strictObject({ table: z.string(), name: z.string(), definition: z.string() })),
	}),
	measurements: z.array(
		z.strictObject({
			scenario: z.string(),
			mode: z.enum(["custom", "generic"]),
			runs: z.number(),
			buffers: SpreadSchema,
			sharedReadMedian: z.number(),
			tempMedian: z.number(),
			executionMs: SpreadSchema,
			planningMsMedian: z.number(),
			rows: z.number(),
			planShape: z.string(),
			indexesUsed: z.array(z.string()),
			textPlan: z.string(),
		}),
	),
	findings: z.array(FindingSchema.extend({ scenario: z.string() })),
	location: LocationSchema.optional(),
});

const InvestigateOutputSchema = z.strictObject({
	environment: z.strictObject({
		server: z.strictObject({ version: z.string(), major: z.number(), explainOptions: z.array(z.string()) }),
		images: z.array(z.strictObject({ file: z.string(), image: z.string(), mismatch: z.boolean() })),
		settings: z.array(z.strictObject({ name: z.string(), value: z.string(), source: z.string() })),
		extensions: z.array(z.strictObject({ name: z.string(), version: z.string() })),
		drizzle: z.strictObject({ orm: z.string(), kit: z.string(), driver: z.string(), migrator: z.string() }).optional(),
	}),
	statements: z.array(InvestigatedStatementSchema),
});

const IndexCandidateSchema = z
	.strictObject({
		table: z.string().describe("schema-qualified table, `public.events`"),
		columns: z.array(z.strictObject({ name: z.string(), order: z.enum(["asc", "desc"]) })),
	})
	.meta({ id: "IndexCandidate" });

const AdviseIndexOutputSchema = z.strictObject({
	query: z.string(),
	params: z.array(z.unknown()),
	alsoParams: z.array(z.array(z.unknown())).optional().describe("the other param sets of --also-params"),
	method: z
		.enum(["hypopg", "all"])
		.describe("hypopg: screened by hypothetical planner cost; all: the first candidates in generated order"),
	winner: z
		.strictObject({
			candidate: IndexCandidateSchema,
			ddl: z.string(),
			drizzleLine: z.string().nullable(),
			prismaLine: z
				.string()
				.optional()
				.describe("the @@index line on the Prisma model, field names (not @map columns), with --prisma"),
			verdict: VerdictSchema,
			renderError: z
				.string()
				.optional()
				.describe(
					"why the repo's drizzle-kit (or prisma migrate diff with --prisma) could not render the winner: ddl is then the raw SQL",
				),
			params: z.array(z.unknown()).optional().describe("the param set the winner drops most, with --also-params"),
			rollout: z.string().optional().describe("how to create the index without a long lock (partitioned parent)"),
		})
		.optional(),
	tried: z.array(
		z.strictObject({
			ddl: z.string(),
			verdict: VerdictSchema,
			scenarios: z
				.array(z.strictObject({ params: z.array(z.unknown()), verdict: VerdictSchema }))
				.optional()
				.describe("the verdict on each param set, with --also-params"),
		}),
	),
	reason: z.string().optional(),
});

const VerifyScenarioSchema = z
	.strictObject({
		name: z.enum(["given", "hot", "cold", "rare", "largest_tenant"]),
		params: z.array(z.unknown()),
		values: z.array(
			z.strictObject({
				param: z.number(),
				column: z.string(),
				type: z.string(),
				operator: z.string(),
				value: z.unknown(),
				rule: z.string().describe("how the value was picked, `most_common_vals[1]`, `largest tenant`"),
			}),
		),
	})
	.meta({ id: "VerifyScenario" });

const VerifyCheckSchema = z
	.strictObject({
		check: z.enum(["same_rows", "no_regression", "generic_plan", "write_cost"]),
		scenario: z.string().optional().describe("the scenario a per scenario check ran on"),
		index: z.string().optional().describe("the candidate index DDL a write_cost check measured"),
		status: z.enum(["pass", "fail", "inconclusive"]),
		reason: z.string().describe("the rule that decided, without measured numbers: stable across runs"),
		excluded: z
			.array(z.string())
			.optional()
			.describe("same_rows on a write: columns left out because they vary on every run (sequence, uuid, clock)"),
		numbers: z.record(z.string(), z.number()),
	})
	.meta({ id: "VerifyCheck" });

const VerifyOutputSchema = z.strictObject({
	query: z.string(),
	candidateQuery: z.string(),
	indexes: z.array(z.string()),
	scenarios: z.array(VerifyScenarioSchema),
	checks: z.array(VerifyCheckSchema),
	verdict: z
		.strictObject({ decision: z.enum(["keep", "reject"]), reason: z.string() })
		.describe("the proposed verdict: the deterministic checks only"),
	verified: VerifierVerdictSchema.optional().describe(
		"the sql-verifier agent's verdict, attached by the caller; the stored one, absent until a verifier ran",
	),
});

const InstalledFilesSchema = z.strictObject({
	written: z.array(z.string()),
	removed: z.array(z.string()).optional().describe("files removed, only with `--uninstall`"),
	skipped: z.array(z.strictObject({ path: z.string(), reason: z.string() })),
});

const AutopilotQuerySchema = z
	.strictObject({
		statement: z.string().describe("statement fingerprint, the name of its directory under queries/"),
		query: z.string(),
		dir: z.string().describe("absolute directory of the query's stage files"),
		status: z.enum(["failed", "no_fix", "awaiting_analysis", "awaiting_verdict", "verified"]),
		verdict: z
			.enum(["confirmed", "downgraded", "rejected", UNVERIFIED])
			.optional()
			.describe("the stored verdict, the sql-verifier's (storedVerdict), once verified"),
		reason: z.string().optional().describe("the agent's reason for no_fix"),
		failure: StageFailureSchema.optional(),
	})
	.meta({ id: "AutopilotQuery" });

const AutopilotOutputSchema = z.strictObject({
	run: z.string().describe("run id, the name of its directory"),
	dir: z.string().describe("absolute run directory, <state dir>/autopilot/<run>"),
	top: z.number().int(),
	resumed: z.boolean(),
	stages: z.array(
		z.strictObject({
			stage: z.enum(AUTOPILOT_STAGES),
			ran: z.number().int(),
			skipped: z.number().int().describe("done by an earlier invocation, read back from its file"),
		}),
	),
	queries: z.array(AutopilotQuerySchema),
	pending: z.array(
		z.strictObject({
			statement: z.string(),
			hook: z.enum(["analysis", "verdict"]),
			file: z.string().describe("the absolute path the agent writes"),
		}),
	),
	report: z.string().optional().describe("absolute path of report.md, absent while an agent hook is pending"),
	agent: z
		.strictObject({
			cli: z.string().nullable().describe("the agent CLI spawned at the hooks (claude, opencode), null when none"),
			reason: z
				.string()
				.optional()
				.describe("why no agent CLI was spawned: --agent none, none on PATH, or a harness session"),
			model: z.string().optional().describe("--model, as passed to the agent CLI"),
			calls: z.number().int().describe("agent CLI calls of the whole run, resumes included"),
			inputTokens: z.number(),
			outputTokens: z.number(),
			cacheReadTokens: z.number(),
			cacheWriteTokens: z.number(),
			costUsd: z.number().describe("as the agent CLI reported it, 0 when it reported none"),
		})
		.optional(),
});

const ReportOutputSchema = z.strictObject({
	format: z.enum(["report", "pr-comment"]),
	command: z.string().describe("the command whose --json run was rendered"),
	findings: z.number().int().describe("findings of the run"),
	omitted: z.number().int().describe("findings left out of the markdown by the size cap (0 for the full report)"),
	markdown: z.string(),
});

const RulesOutputSchema = z.union([
	z.strictObject({ rules: z.array(z.strictObject({ id: z.enum(RULE_IDS), summary: z.string() })) }),
	z.strictObject({ id: z.enum(RULE_IDS), summary: z.string(), markdown: z.string() }),
]);
const MigrationChangeSchema = z.strictObject({
	line: z.number().int().describe("1-based line of the statement in the migration file"),
	sql: z.string(),
	table: z.string().nullable(),
	kind: z.string().nullable().describe("case of the lock table, null when khazad does not classify the statement"),
	lock: z.string().nullable().describe("strongest lock on the table, as pg_locks names it"),
	rewrite: z.boolean().nullable(),
	scan: z.boolean().nullable().describe("reads the whole table while holding the lock"),
	newTable: z.boolean().describe("the table was created earlier in the same migration: empty, never flagged"),
	fix: z.array(z.string()).describe("safer SQL lines, empty when the change is not flagged"),
});

const MigrationsOutputSchema = z.strictObject({
	dir: z.string(),
	pgVersion: z.number().int(),
	migrations: z.array(z.strictObject({ file: z.string(), changes: z.array(MigrationChangeSchema) })),
	findings: z.array(FindingSchema),
});

const InstallOutputSchema = z.strictObject({
	harness: z.string(),
	dir: z.string(),
	mode: z.enum(["symlink", "copy"]),
	...InstalledFilesSchema.shape,
	commands: z.strictObject({ dir: z.string(), ...InstalledFilesSchema.shape }),
});

const McpOutputSchema = z
	.strictObject({})
	.describe("always empty: khazad mcp speaks the MCP protocol on stdout and refuses --json");

const InitOutputSchema = z.strictObject({
	path: z.string(),
	config: ConfigSchema,
	detected: z.strictObject({ drizzleConfig: z.string().nullable(), postgresImages: z.array(z.string()) }),
	gitignore: z.array(z.string()).describe("lines to add to .gitignore: ignore the state, keep the baseline"),
});

const BaselineOutputSchema = z.strictObject({
	action: z.enum(["accept", "list", "prune"]),
	dir: z.string(),
	changed: z.number().int().describe("entries added (accept) or dropped (prune), 0 for list"),
	baseline: BaselineSchema,
	warnings: z.array(z.string()).describe("ledger lines skipped as unreadable"),
});

const DiffEntrySchema = z.strictObject({
	fingerprint: z.string(),
	rule: z.enum(RULE_IDS),
	buffers: z.number().optional(),
});

const DiffRefSchema = z.strictObject({
	ref: z.string().describe("what was asked: a run id, last or baseline"),
	id: z.string().describe("the run id it resolved to, or baseline"),
});

const DiffOutputSchema = z.strictObject({
	from: DiffRefSchema,
	to: DiffRefSchema,
	tolerancePercent: z
		.number()
		.describe("buffers may grow by this much (and by the buffer floor) before a finding is worsened"),
	new: z.array(DiffEntrySchema).describe("findings of `to` absent from `from`"),
	fixed: z.array(DiffEntrySchema).describe("findings of `from` absent from `to`"),
	worsened: z.array(
		z.strictObject({
			fingerprint: z.string(),
			rule: z.enum(RULE_IDS),
			before: z.number(),
			after: z.number(),
		}),
	),
	unchanged: z.array(DiffEntrySchema),
	verdicts: z.strictObject({
		before: z.array(z.string()),
		after: z.array(z.string()),
		worsened: z.boolean().describe("more rejected verdicts in `to`; false when a side has no verdicts (baseline)"),
	}),
	warnings: z.array(z.string()).describe("ledger lines skipped as unreadable"),
});

const SeedOutputSchema = z.strictObject({
	source: z.string().describe("the snapshot file, or current for the connected database"),
	seed: z.string(),
	scale: z.number(),
	generator: z.number().int().describe("version of the generator: the same seed gives the same data only within one"),
	tables: z.array(z.strictObject({ table: z.string(), rows: z.number().int() })).describe("in insertion order"),
	warnings: z.array(z.string()),
	out: z.string().nullable().describe("file the script was written to, null when it is the text output"),
	script: z.string().describe("the SQL: INSERT ... SELECT generate_series per table, commits nothing itself"),
});

/**
 * The `result` schema of each command, keyed by the command name the envelope carries (`agents`
 * is `agents install`, the alias of `install`). Contract: a command missing here has no `--json` contract.
 */
export const outputSchemas = {
	probe: ProbeOutputSchema,
	stats: z.union([StatsOutputSchema, StatsSnapshotSchema]),
	explain: ExplainOutputSchema,
	compare: CompareOutputSchema,
	audit: AuditOutputSchema,
	statements: StatementsOutputSchema,
	drizzle: DrizzleOutputSchema,
	"drizzle-env": DrizzleEnvOutputSchema,
	"drizzle-ddl": DrizzleDdlOutputSchema,
	security: SecurityOutputSchema,
	prisma: PrismaOutputSchema,
	"prisma-env": PrismaEnvOutputSchema,
	investigate: InvestigateOutputSchema,
	"advise-index": AdviseIndexOutputSchema,
	verify: VerifyOutputSchema,
	autopilot: AutopilotOutputSchema,
	report: ReportOutputSchema,
	rules: RulesOutputSchema,
	agents: InstallOutputSchema,
	install: InstallOutputSchema,
	init: InitOutputSchema,
	mcp: McpOutputSchema,
	baseline: BaselineOutputSchema,
	diff: DiffOutputSchema,
	migrations: MigrationsOutputSchema,
	seed: SeedOutputSchema,
} as const;

/** Name of a command with a `--json` contract. */
export type CommandName = keyof typeof outputSchemas;

/** The `result` of a successful run of command `C`, as a consumer reads it. */
export type CommandResult<C extends CommandName> = z.infer<(typeof outputSchemas)[C]>;
