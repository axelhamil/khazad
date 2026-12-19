import { beforeAll, describe, expect, test } from "bun:test";
import Ajv, { type ValidateFunction } from "ajv";
import { CATALOG_SECURITY_RULE_IDS, type RuleId } from "../rule-ids.ts";
import { type ContractFinding, SARIF_LEVEL, toSarif } from "../sarif.ts";
import vendoredSchema from "./sarif-schema-2.1.0.json" with { type: "json" };

const TOOL = { name: "khazad", version: "0.0.0" } as const;
const PATHS = { root: "/repo", cwd: "/repo" };

const seqScan: ContractFinding = {
	rule: "seq_scan_selective_filter",
	hint: "add an index on events (tenant_id)",
	location: { file: "queries/tenant events.sql", line: 3 },
};

/** Compiling the SARIF schema takes about 5 s on a busy CI runner, bun test's default timeout: once, before the tests. */
const COMPILE_TIMEOUT_MS = 60_000;

let validate: ValidateFunction;

function validator(): ValidateFunction {
	const { $schema: _draft, id: _id, ...schema } = vendoredSchema;
	const ajv = new Ajv({ allErrors: true });

	ajv.addFormat("uri", (value) => URL.canParse(value));
	ajv.addFormat("uri-reference", (value) => URL.canParse(value, "file:///"));
	ajv.addFormat("date-time", (value) => !Number.isNaN(Date.parse(value)));

	return ajv.compile(schema);
}

beforeAll(() => {
	validate = validator();
}, COMPILE_TIMEOUT_MS);

describe("toSarif", () => {
	test("a finding with file and line becomes one result with startLine and the rule id", () => {
		const log = toSarif([seqScan], TOOL, PATHS);
		const results = log.runs[0]?.results ?? [];

		expect(results).toHaveLength(1);
		expect(results[0]?.ruleId).toBe("seq_scan_selective_filter");
		expect(results[0]?.level).toBe("error");
		expect(results[0]?.message.text).toBe(seqScan.hint);
		expect(results[0]?.locations[0]?.physicalLocation.artifactLocation.uri).toBe("queries/tenant%20events.sql");
		expect(results[0]?.locations[0]?.physicalLocation.region.startLine).toBe(3);
	});

	test("uris are relative to %SRCROOT%, the root: a cwd relative or absolute file is rewritten, one outside is dropped", () => {
		const log = toSarif(
			[
				{ ...seqScan, location: { file: "tenant.sql", line: 3 } },
				{ rule: "n_plus_one", hint: "batch it", location: { file: "/repo/src/orders.repository.ts", line: 12 } },
				{ rule: "stale_stats", hint: "outside", location: { file: "/elsewhere/q.sql", line: 1 } },
				{ rule: "stale_stats", hint: "parent", location: { file: "../../q.sql", line: 1 } },
			],
			TOOL,
			{ root: "/repo", cwd: "/repo/queries" },
		);
		const artifacts = log.runs[0].results.map((result) => result.locations[0].physicalLocation.artifactLocation);

		expect(artifacts).toEqual([
			{ uri: "queries/tenant.sql", uriBaseId: "%SRCROOT%" },
			{ uri: "src/orders.repository.ts", uriBaseId: "%SRCROOT%" },
		]);
		expect(log.runs[0].originalUriBaseIds).toEqual({ "%SRCROOT%": { uri: "file:///repo/" } });
		expect(validate(log)).toBe(true);
	});

	test("a finding without location is skipped and the log is valid with zero results", () => {
		const log = toSarif([{ rule: "stale_stats", hint: "ANALYZE events" }], TOOL, PATHS);

		expect(log.runs[0]?.results).toEqual([]);
		expect(validate(log)).toBe(true);
	});

	test("results are sorted by uri, line, then rule id", () => {
		const log = toSarif(
			[
				{ rule: "stale_stats", hint: "b", location: { file: "b.sql", line: 1 } },
				{ rule: "stale_stats", hint: "a", location: { file: "a.sql", line: 9 } },
				{ rule: "estimate_off", hint: "a", location: { file: "a.sql", line: 9 } },
				{ rule: "stale_stats", hint: "a", location: { file: "a.sql", line: 2 } },
			],
			TOOL,
			PATHS,
		);
		const order = log.runs[0]?.results.map((result) => {
			const physical = result.locations[0]?.physicalLocation;

			return `${physical?.artifactLocation.uri}:${physical?.region.startLine}:${result.ruleId}`;
		});

		expect(order).toEqual([
			"a.sql:2:stale_stats",
			"a.sql:9:estimate_off",
			"a.sql:9:stale_stats",
			"b.sql:1:stale_stats",
		]);
	});

	const catalogRules: [RuleId, (typeof SARIF_LEVEL)[RuleId], string, number][] = [
		["app_role_superuser", "error", "9.0", 250],
		["app_role_bypass_rls", "error", "8.0", 863],
		["app_role_create_privileges", "warning", "6.5", 269],
		["app_role_owns_rls_table", "error", "7.5", 863],
		["schema_create_to_public", "warning", "7.0", 732],
		["public_table_grant", "warning", "6.5", 732],
		["public_default_privileges", "warning", "6.5", 732],
		["security_definer_search_path", "error", "8.0", 426],
		["function_in_writable_schema", "warning", "6.0", 427],
		["external_access_extension", "warning", "5.0", 829],
		["sensitive_column_plain_text", "note", "3.0", 312],
		["tenant_table_without_rls", "warning", "6.5", 862],
		["rls_enabled_without_policy", "warning", "4.0", 863],
		["rls_policy_tenant_drift", "error", "7.5", 863],
	];

	test.each(catalogRules)("code scanning ranks %s as %s, severity %s, CWE %i", (id, level, severity, cwe) => {
		const rule = toSarif([], TOOL, PATHS).runs[0].tool.driver.rules.find((item) => item.id === id);

		expect(rule).toEqual({
			id,
			defaultConfiguration: { level },
			properties: { "security-severity": severity, tags: ["security", `external/cwe/cwe-${cwe}`] },
		});
	});

	test("every catalog security rule has its level pinned above, a migration that drops RLS is an error", () => {
		const pinned: string[] = catalogRules.map(([id]) => id);

		expect(pinned).toEqual([...CATALOG_SECURITY_RULE_IDS]);
		expect(SARIF_LEVEL.rls_disabled).toBe("error");
	});

	test("output validates against the vendored SARIF 2.1.0 JSON schema, a security finding and one without location included", () => {
		const raw: ContractFinding = {
			rule: "sql_raw_dynamic",
			hint: "sql.raw() inserts its argument unescaped",
			location: { file: "src/orders.ts", line: 12 },
		};
		const valid = validate(toSarif([seqScan, raw, { rule: "n_plus_one", hint: "batch it" }], TOOL, PATHS));

		expect(validate.errors ?? []).toEqual([]);
		expect(valid).toBe(true);
	});
});
