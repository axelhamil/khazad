import type { KhazadConfig } from "@packages/contract/config";
import type { CommandFinding, OptionValues } from "@packages/kit/command";
import { DEFAULT_TIMEOUTS } from "@packages/pg/connection";
import { type ResolvedUrl, resolveDatabaseUrl } from "@packages/pg/url";
import { ConfigError } from "./config-error.ts";

/**
 * The one resolver of every setting a flag and the config can both give: flag over config over
 * default. Returns the option values with `fail-on`, `timeout` and `lock-timeout` always set, `repo`,
 * `schema` and `migrations` filled from `drizzle.*`, `state-dir` from `state.dir`, `tenant-column` from `tenantColumns`,
 * `app-role` and `sensitive-columns` from `security.*`, `from-stats`, `scale` and `seed` from `seed.*`, each only when
 * the command declares it (`declared`).
 */
export function applyConfig(
	values: OptionValues,
	config: KhazadConfig | undefined,
	declared: readonly string[],
): OptionValues {
	const resolved: OptionValues = {
		...values,
		"fail-on": values["fail-on"] ?? config?.failOn ?? "none",
		timeout: values.timeout ?? config?.thresholds?.statementTimeout ?? DEFAULT_TIMEOUTS.statementTimeout,
		"lock-timeout": values["lock-timeout"] ?? config?.thresholds?.lockTimeout ?? DEFAULT_TIMEOUTS.lockTimeout,
	};

	if (declared.includes("repo")) resolved.repo ??= config?.drizzle?.repo;

	if (declared.includes("schema")) resolved.schema ??= config?.drizzle?.schema;

	if (declared.includes("state-dir")) resolved["state-dir"] ??= config?.state?.dir;

	if (declared.includes("tenant-column")) resolved["tenant-column"] ??= config?.tenantColumns;
	if (declared.includes("app-role")) resolved["app-role"] ??= config?.security?.appRole;

	if (declared.includes("sensitive-columns")) resolved["sensitive-columns"] ??= config?.security?.sensitiveColumns;

	if (declared.includes("migrations")) resolved.migrations ??= config?.drizzle?.migrations;

	if (declared.includes("from-stats")) {
		resolved["from-stats"] ??= config?.seed?.source;
		resolved.scale ??= config?.seed?.scale?.toString();
		resolved.seed ??= config?.seed?.seed;
	}

	return Object.fromEntries(Object.entries(resolved).filter(([, value]) => value !== undefined));
}

/**
 * Database URL: `--url`, then the config (`database.env` names a variable, `database.url` is a
 * literal), then the default chain (env `DATABASE_URL`, `.env`, `.env.example`). The local-only guard
 * runs on the result when the session opens, whatever the source.
 * Contract: a named variable that is not set throws a ConfigError instead of falling back.
 */
export function resolveUrl(flagUrl: string | undefined, config: KhazadConfig | undefined, cwd: string): ResolvedUrl {
	const database = config?.database;

	if (flagUrl || !database) return resolveDatabaseUrl(flagUrl, cwd);

	if ("url" in database) return { url: database.url, source: "config database.url" };

	const url = process.env[database.env];

	if (!url) throw new ConfigError("config_env_missing", `database.env names ${database.env}, which is not set.`);

	return { url, source: `config database.env ${database.env}` };
}

/**
 * Drops the findings the config ignores. An entry with only a `rule` drops every finding of that rule;
 * entries scoped by `table` or `fingerprint` wait for findings that carry them (nothing is dropped).
 */
export function ignoreFindings(
	findings: readonly CommandFinding[],
	config: KhazadConfig | undefined,
): readonly CommandFinding[] {
	const ignored = new Set<string>(
		(config?.ignore ?? []).filter((entry) => !entry.table && !entry.fingerprint).map((entry) => entry.rule),
	);

	return findings.filter((finding) => !ignored.has(finding.rule));
}
