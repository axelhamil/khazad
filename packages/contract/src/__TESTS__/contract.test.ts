import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { outputJsonSchema, parseEnvelope, SCHEMA_VERSION } from "../envelope.ts";
import { RULE_IDS } from "../rule-ids.ts";

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function branches(): JsonObject[] {
	const anyOf = outputJsonSchema().anyOf;

	return Array.isArray(anyOf) ? anyOf.filter(isObject) : [];
}

function property(branch: JsonObject, key: string): JsonObject | undefined {
	const value = isObject(branch.properties) ? branch.properties[key] : undefined;

	return isObject(value) ? value : undefined;
}

const SNAPSHOT = join(import.meta.dir, "..", "..", "schema", "khazad-output.schema.json");

const auditDocument = {
	schemaVersion: SCHEMA_VERSION,
	command: "audit",
	ok: true,
	connection: { url: "postgres://u:***@localhost:5432/app", source: "--url" },
	server: { version: "18.1", versionNum: 180001 },
	result: {
		countersSince: { age: 12, since_start: true },
		unused: [],
		duplicates: [],
		redundant: [],
		invalid: [],
		unindexedForeignKeys: [],
		deadOrUnanalyzed: [],
		lowCacheHit: [],
		sequences: [],
		lowHot: [],
	},
};

describe("rule ids", () => {
	test("RULE_IDS has no duplicate and every id matches /^[a-z][a-z0-9_]*$/", () => {
		expect(new Set(RULE_IDS).size).toBe(RULE_IDS.length);

		for (const id of RULE_IDS) expect(id).toMatch(/^[a-z][a-z0-9_]*$/);
	});
});

describe("envelope", () => {
	test("a version 1 document whose result matches its command schema parses", () => {
		expect(parseEnvelope(auditDocument).command).toBe("audit");
	});

	test("a document with schemaVersion 2 is rejected by parseEnvelope", () => {
		expect(() => parseEnvelope({ ...auditDocument, schemaVersion: 2 })).toThrow();
	});

	test("a result that drifted from its command schema is rejected", () => {
		expect(() => parseEnvelope({ ...auditDocument, result: { ...auditDocument.result, unused: "none" } })).toThrow();
	});

	test("a success with a null result is rejected by parseEnvelope and by the JSON Schema", () => {
		const auditBranches = branches().filter((branch) => property(branch, "command")?.const === "audit");
		const success = auditBranches.find((branch) => property(branch, "ok")?.const === true);
		const failure = auditBranches.find((branch) => property(branch, "ok")?.const === false);

		expect(() => parseEnvelope({ ...auditDocument, result: null })).toThrow();
		expect(auditBranches).toHaveLength(2);
		expect(JSON.stringify(success && property(success, "result"))).not.toContain("null");
		expect(failure && property(failure, "result")).toEqual({ type: "null" });
	});

	test("an unknown key in a result is rejected", () => {
		expect(() => parseEnvelope({ ...auditDocument, result: { ...auditDocument.result, extra: [] } })).toThrow();
	});

	test("a catalog row with a column its query does not read is rejected", () => {
		const unused = { index_name: "orders_x", table_name: "orders", size: 8192, definition: "CREATE INDEX ..." };

		expect(parseEnvelope({ ...auditDocument, result: { ...auditDocument.result, unused: [unused] } }).ok).toBe(true);
		expect(() =>
			parseEnvelope({ ...auditDocument, result: { ...auditDocument.result, unused: [{ ...unused, extra: 1 }] } }),
		).toThrow();
		expect(() =>
			parseEnvelope({ ...auditDocument, result: { ...auditDocument.result, countersSince: { age: "12" } } }),
		).toThrow();
	});

	test("an unknown command is rejected", () => {
		expect(() => parseEnvelope({ ...auditDocument, command: "vacuum" })).toThrow();
	});

	test("a failed run carries an error and a null result", () => {
		const failed = {
			schemaVersion: SCHEMA_VERSION,
			command: "explain",
			ok: false,
			error: { code: "database", message: "connection refused" },
			result: null,
		};

		expect(parseEnvelope(failed).ok).toBe(false);
		expect(() => parseEnvelope({ ...failed, error: undefined })).toThrow();
	});
});

describe("JSON Schema snapshot", () => {
	test("committed JSON Schema equals the generated one", () => {
		const committed: unknown = JSON.parse(readFileSync(SNAPSHOT, "utf8"));

		expect(committed).toEqual(outputJsonSchema());
	});
});

describe("run fixtures", () => {
	const dir = join(import.meta.dir, "..", "..", "fixtures");
	const files = readdirSync(dir).filter((name) => name.endsWith(".json"));

	test("there is at least one fixture", () => {
		expect(files.length).toBeGreaterThan(0);
	});

	for (const file of files)
		test(`${file} validates against the contract`, () => {
			expect(() => parseEnvelope(JSON.parse(readFileSync(join(dir, file), "utf8")))).not.toThrow();
		});
});
