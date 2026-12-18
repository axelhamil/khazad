import { z } from "zod";
import { RULE_IDS } from "./rule-ids.ts";

/** Name of the project config file looked up at the git root. */
export const CONFIG_FILE = "khazad.config.ts";

/** Version of the config file format; a renamed, retyped or removed key bumps it. */
export const CONFIG_VERSION = 1;

const DatabaseSchema = z.union([
	z.strictObject({ env: z.string().min(1).describe("name of the environment variable holding the local URL") }),
	z.strictObject({ url: z.string().min(1).describe("literal local URL, checked by the local-only guard") }),
]);

const IgnoreSchema = z.strictObject({
	rule: z.enum(RULE_IDS),
	table: z.string().min(1).optional(),
	fingerprint: z.string().min(1).optional(),
});

/**
 * Schema of `khazad.config.ts` (its default export). Every object is strict: an unknown key is an
 * error, never ignored. Contract: casing and key names are public, frozen by `CONFIG_VERSION`.
 */
export const ConfigSchema = z.strictObject({
	schemaVersion: z.literal(CONFIG_VERSION),
	database: DatabaseSchema.optional(),
	drizzle: z
		.strictObject({
			repo: z.string().min(1).optional().describe("package dir that depends on drizzle-orm"),
			schema: z.array(z.string().min(1)).optional().describe("schema modules for db.query.*"),
			migrations: z.string().min(1).optional().describe("drizzle-kit out dir that khazad migrations lint reads"),
		})
		.optional(),
	tenantColumns: z.array(z.string().min(1)).optional(),
	security: z
		.strictObject({
			appRole: z.string().min(1).optional().describe("role the application connects as, for audit --security"),
			sensitiveColumns: z
				.array(z.string().min(1))
				.optional()
				.describe("column name fragments flagged on plain text columns by audit --security"),
		})
		.optional(),
	thresholds: z
		.strictObject({
			statementTimeout: z.string().min(1).optional(),
			lockTimeout: z.string().min(1).optional(),
		})
		.optional(),
	state: z
		.strictObject({
			dir: z.string().min(1).optional().describe("state directory, default .khazad at the git root"),
			record: z.boolean().optional().describe("append a ledger line on every run, as --record does"),
		})
		.optional(),
	seed: z
		.strictObject({
			source: z.string().min(1).optional().describe("snapshot file, or current, as --from-stats"),
			scale: z.number().positive().optional().describe("row count multiplier, as --scale"),
			seed: z.string().min(1).optional().describe("seed of the generator, as --seed"),
		})
		.optional(),
	failOn: z
		.string()
		.min(1)
		.optional()
		.describe("none, any, new, critical, high, medium, low, or rule ids separated by commas"),
	ignore: z.array(IgnoreSchema).optional(),
});

/** A validated `khazad.config.ts`. */
export type KhazadConfig = z.infer<typeof ConfigSchema>;

/** Outcome of `parseConfig`: the config, or the problems found and whether one is an unknown key. */
export type ConfigParse = { ok: true; config: KhazadConfig } | { ok: false; unknownKey: boolean; problems: string[] };

/**
 * Validates the default export of a config file against `ConfigSchema`.
 * Contract: never throws; each problem is one line `path: reason`, the path joined by dots.
 */
export function parseConfig(value: unknown): ConfigParse {
	const parsed = ConfigSchema.safeParse(value);

	if (parsed.success) return { ok: true, config: parsed.data };

	return {
		ok: false,
		unknownKey: parsed.error.issues.some((issue) => issue.code === "unrecognized_keys"),
		problems: parsed.error.issues.map((issue) => {
			const where = issue.path.join(".") || "(root)";

			if (issue.code === "unrecognized_keys")
				return `${where}: unknown key ${issue.keys.map((key) => `"${key}"`).join(", ")}`;

			return `${where}: ${issue.message}`;
		}),
	};
}
