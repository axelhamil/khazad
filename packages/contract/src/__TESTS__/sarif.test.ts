import { beforeAll, describe, expect, test } from "bun:test";
import Ajv, { type ValidateFunction } from "ajv";
import { RULE_IDS, SECURITY_RULE_IDS } from "../rule-ids.ts";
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

	test("log has version 2.1.0, one run, driver name khazad, rules unique by id", () => {
		const log = toSarif([seqScan], TOOL, PATHS);
		const ids = log.runs[0]?.tool.driver.rules.map((rule) => rule.id) ?? [];

		expect(log.version).toBe("2.1.0");
		expect(log.runs).toHaveLength(1);
		expect(log.runs[0]?.tool.driver.name).toBe("khazad");
		expect(ids).toEqual([...RULE_IDS]);
		expect(new Set(ids).size).toBe(ids.length);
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

	test("levels default to warning, error for the rules that cost the most", () => {
		const errors = RULE_IDS.filter((rule) => SARIF_LEVEL[rule] === "error");

		expect(errors).toEqual([
			"seq_scan_selective_filter",
			"sort_spills_to_disk",
			"n_plus_one",
			"app_role_superuser",
			"app_role_bypass_rls",
			"app_role_owns_rls_table",
			"security_definer_search_path",
			"rls_policy_tenant_drift",
			"sql_raw_dynamic",
			"execute_dynamic_string",
			"sql_string_concatenation",
			"drizzle_orm_vulnerable_version",
			"where_may_be_undefined",
			"write_without_where",
			"mass_assignment",
			"rls_disabled",
			"index_not_concurrent",
			"add_column_rewrite",
			"column_type_rewrite",
			"unique_constraint_lock",
			"n_plus_one_scaling",
		]);
		expect(SARIF_LEVEL.stale_stats).toBe("warning");
	});

	test("a security rule carries its security-severity and CWE tag, a plan rule none", () => {
		const rules = toSarif([], TOOL, PATHS).runs[0]?.tool.driver.rules ?? [];
		const definer = rules.find((rule) => rule.id === "security_definer_search_path");
		const hint = rules.find((rule) => rule.id === "sensitive_column_plain_text");
		const raw = rules.find((rule) => rule.id === "sql_raw_dynamic");

		expect(definer?.properties).toEqual({ "security-severity": "8.0", tags: ["security", "external/cwe/cwe-426"] });
		expect(raw?.properties).toEqual({ "security-severity": "9.0", tags: ["security", "external/cwe/cwe-89"] });
		expect(hint?.defaultConfiguration.level).toBe("note");
		expect(rules.find((rule) => rule.id === "stale_stats")?.properties).toBeUndefined();
		expect(rules.filter((rule) => rule.properties).map((rule) => rule.id)).toEqual([...SECURITY_RULE_IDS]);
	});

	test("a located security finding validates against the vendored SARIF 2.1.0 JSON schema", () => {
		const raw: ContractFinding = {
			rule: "sql_raw_dynamic",
			hint: "sql.raw() inserts its argument unescaped",
			location: { file: "src/orders.ts", line: 12 },
		};
		const log = toSarif([raw], TOOL, PATHS);
		const valid = validate(log);

		expect(validate.errors ?? []).toEqual([]);
		expect(valid).toBe(true);
		expect(log.runs[0].results[0]?.locations[0].physicalLocation.artifactLocation.uri).toBe("src/orders.ts");
	});

	test("output validates against the vendored SARIF 2.1.0 JSON schema", () => {
		const valid = validate(toSarif([seqScan, { rule: "n_plus_one", hint: "batch it" }], TOOL, PATHS));

		expect(validate.errors ?? []).toEqual([]);
		expect(valid).toBe(true);
	});
});
