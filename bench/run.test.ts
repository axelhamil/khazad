import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { failureEnvelope, successEnvelope } from "@packages/contract/envelope";
import { CONTAINER_STOP_TIMEOUT } from "@packages/test/container";
import { commitSql } from "@packages/test/helpers";
import { type HypopgServer, startHypopgContainer } from "@packages/test/hypopg-server";
import { SQL } from "bun";
import { DEFECTS, type Defect, NOISY_RULES } from "./defects.ts";
import { dropEvalDatabase, loadEvalDatabase } from "./eval-database.ts";
import { judge, runDefect, summarize } from "./run.ts";
import { type DefectResult, score } from "./score.ts";

const ADVISOR_DEFECT: Defect = {
	id: "advisor",
	command: "advise-index",
	args: [],
	expect: { winnerColumns: ["tenant_id"] },
};
const TWO_RUNS_TIMEOUT = 4_000;
const NO_WINNER_DEFECT: Defect = { ...ADVISOR_DEFECT, expect: { noWinner: true } };
const KEEP = {
	decision: "keep",
	rule: "shared hit + read drop >= 10 %",
	reason: "",
	bufferChange: -0.9,
	timeChange: 0,
};

function adviceOutput(columns: string[] | undefined, decision = "keep"): string {
	const winner = columns && {
		candidate: { table: "public.events", columns: columns.map((name) => ({ name, order: "asc" })) },
		ddl: "CREATE INDEX ...",
		drizzleLine: null,
		verdict: { ...KEEP, decision },
	};
	const result = { query: "SELECT 1", params: [], method: "hypopg", tried: [], ...(winner ? { winner } : {}) };

	return JSON.stringify(successEnvelope("advise-index", result, undefined));
}

const PLANTED = (defect: Defect): boolean =>
	(defect.expect.rules?.length ?? 0) > 0 ||
	(defect.expect.failedChecks?.length ?? 0) > 0 ||
	(defect.expect.flagged?.length ?? 0) > 0 ||
	defect.expect.auditSection !== undefined ||
	defect.expect.winnerColumns !== undefined;

const REDUNDANT_ROW = {
	index_name: "invoices_user_id_idx",
	covered_by: "invoices_user_id_created_at_idx",
	schema_name: "public",
	table_name: "invoices",
	size: 8192,
	definition: "CREATE INDEX invoices_user_id_idx ON public.invoices USING btree (user_id)",
};

const AUDIT_DEFECT: Defect = { id: "redundant", command: "audit", args: [], expect: { auditSection: "redundant" } };

function auditOutput(redundant: unknown[], extra: Record<string, unknown> = {}): string {
	const sections = ["unused", "duplicates", "invalid", "unindexedForeignKeys", "deadOrUnanalyzed", "lowCacheHit"];
	const empty = Object.fromEntries([...sections, "sequences", "lowHot"].map((section) => [section, []]));

	return JSON.stringify(
		successEnvelope(
			"audit",
			{ countersSince: { age: 0, since_start: true }, ...empty, redundant, ...extra },
			undefined,
		),
	);
}

const SECURITY_DEFECT: Defect = {
	id: "security",
	command: "audit",
	args: ["--security"],
	expect: {
		flagged: [{ rule: "security_definer_search_path", object: "sec.definer_open()" }],
		notFlagged: [{ rule: "security_definer_search_path", object: "sec.definer_pinned()" }],
	},
};

function securityOutput(nodes: string[]): string {
	const findings = nodes.map((node) => ({
		rule: "security_definer_search_path",
		node,
		path: "",
		costMs: 0,
		buffers: 0,
		numbers: {},
		hint: "pin its search_path",
		scope: "schema",
	}));
	return auditOutput([], { security: { appRole: null, findings, notChecked: [] } });
}

describe("runner without a database", () => {
	test("a security defect passes when its object is flagged and its control is not", () => {
		expect(judge(SECURITY_DEFECT, 0, securityOutput(["sec.definer_open()"])).pass).toBe(true);
		expect(judge(SECURITY_DEFECT, 0, securityOutput(["sec.definer_pinned()"])).reasons).toEqual([
			"missing security_definer_search_path on sec.definer_open()",
			"unexpected security_definer_search_path on sec.definer_pinned()",
		]);
	});

	test("runner exits 1 when one defect fails", () => {
		const results: DefectResult[] = [
			{ id: "fk-no-index", found: [], exitCode: 0, pass: true, reasons: [] },
			{ id: "deep-offset", found: [], exitCode: 0, pass: false, reasons: ["missing rule deep_offset"] },
		];

		const { lines, exitCode } = summarize(results, DEFECTS);

		expect(exitCode).toBe(1);
		expect(lines).toContain("PASS fk-no-index");
		expect(lines).toContain("FAIL deep-offset: missing rule deep_offset");
		expect(lines.at(-1)).toBe(
			`score: detected 1/${DEFECTS.filter((defect) => PLANTED(defect)).length}, falseAlarms 0, falseKeeps 0`,
		);
	});

	test("a defect passes on its audit section only when the section is filled and the run succeeded", () => {
		const failure = JSON.stringify(failureEnvelope("audit", { code: "database", message: "connection refused" }));

		expect(judge(AUDIT_DEFECT, 0, auditOutput([REDUNDANT_ROW])).pass).toBe(true);
		expect(judge(AUDIT_DEFECT, 0, auditOutput([])).reasons).toEqual(["audit section redundant is empty"]);
		expect(judge(AUDIT_DEFECT, 4, failure).reasons).toEqual(["exit code 4", "khazad failed: connection refused"]);
	});
});

const CONTROL: Defect = {
	id: "controls",
	command: "audit",
	args: [],
	expect: { absentNodes: ["accounts_handle_key"], nodes: ["accounts_handle_idx"] },
};

function auditFindingsOutput(nodes: string[], fix?: string): string {
	const empty = Object.fromEntries(
		[
			"unused",
			"duplicates",
			"redundant",
			"invalid",
			"unindexedForeignKeys",
			"deadOrUnanalyzed",
			"lowCacheHit",
			"sequences",
			"lowHot",
		].map((section) => [section, []]),
	);
	const findings = nodes.map((node) => ({
		rule: "duplicate_index",
		node,
		path: "",
		costMs: 0,
		buffers: 0,
		numbers: {},
		hint: "",
		...(fix ? { fix } : {}),
	}));

	return JSON.stringify(
		successEnvelope("audit", { countersSince: { age: 0, since_start: true }, ...empty, findings }, undefined),
	);
}

describe("audit finding nodes", () => {
	test("a control fails on a finding naming a forbidden node, counted as a false alarm, and a defect on a missing node", () => {
		const judged = judge(CONTROL, 0, auditFindingsOutput(["accounts_handle_idx", "accounts_handle_key"]));

		expect(judge(CONTROL, 0, auditFindingsOutput(["accounts_handle_idx"])).pass).toBe(true);
		expect(judged.reasons).toEqual(["unexpected finding on accounts_handle_key"]);
		expect(score([judged], [CONTROL]).falseAlarms).toBe(1);
		expect(judge(CONTROL, 0, auditFindingsOutput([])).reasons).toEqual(["no finding on accounts_handle_idx"]);
	});

	test("the Drizzle fix of a finding must be the expected line", () => {
		const defect: Defect = { ...CONTROL, expect: { fix: { node: "fk", line: "index(a)" } } };

		expect(judge(defect, 0, auditFindingsOutput(["fk"], "index(a)")).pass).toBe(true);
		expect(judge(defect, 0, auditFindingsOutput(["fk"])).reasons).toEqual(["fk fix is missing, not index(a)"]);
	});
});

describe("advisor judgement", () => {
	test("the winner must have exactly the expected key columns and be a keep", () => {
		expect(judge(ADVISOR_DEFECT, 0, adviceOutput(["tenant_id"])).pass).toBe(true);
		expect(judge(ADVISOR_DEFECT, 0, adviceOutput(["tenant_id", "created_at"])).reasons).toEqual([
			"winner (tenant_id, created_at) where (tenant_id) was expected",
		]);
		expect(judge(ADVISOR_DEFECT, 0, adviceOutput(["created_at", "tenant_id"])).reasons).toEqual([
			"winner (created_at, tenant_id) where (tenant_id) was expected",
		]);
		expect(judge(ADVISOR_DEFECT, 0, adviceOutput(["tenant_id"], "keep (time only)")).reasons).toEqual([
			"winner verdict keep (time only) where keep was expected",
		]);
		expect(judge(ADVISOR_DEFECT, 0, adviceOutput(undefined)).reasons).toEqual([
			"no winner where (tenant_id) was expected",
		]);
	});

	test("a defect without hypopg fails when the run was screened by it: the fallback order was not exercised", () => {
		const plain: Defect = { ...ADVISOR_DEFECT, withoutHypopg: true };

		expect(judge(plain, 0, adviceOutput(["tenant_id"])).reasons).toEqual([
			"screened by hypopg where a run without it was expected",
		]);
	});

	test("a no-winner defect fails on any winner and keeps it for the false keep count", () => {
		const judged = judge(NO_WINNER_DEFECT, 0, adviceOutput(["tenant_id"]));

		expect(judge(NO_WINNER_DEFECT, 0, adviceOutput(undefined)).pass).toBe(true);
		expect(judged.reasons).toEqual(["unexpected winner (tenant_id): no candidate should win"]);
		expect(judged.winner).toEqual({ columns: ["tenant_id"], decision: "keep" });
	});
});

describe("reject control", () => {
	test("a keep on the useless-index control is a false keep and fails the run", () => {
		const keep: DefectResult = {
			id: "useless-index",
			found: [],
			verdict: "keep",
			exitCode: 0,
			pass: false,
			reasons: [],
		};
		const reject: DefectResult = { ...keep, verdict: "reject", pass: true };

		expect(score([keep]).falseKeeps).toBe(1);
		expect(score([reject]).falseKeeps).toBe(0);
		expect(summarize([keep]).exitCode).toBe(1);
	});
});

describe("verify judgement", () => {
	const PLANTED: Defect = {
		id: "verify",
		command: "verify",
		args: [],
		expect: { verdict: "reject", failedChecks: ["no_regression"] },
	};

	function verifyOutput(decision: "keep" | "reject", failed: string[]): string {
		const checks = failed.map((check) => ({ check, scenario: "cold", status: "fail", reason: "", numbers: {} }));
		const result = {
			query: "SELECT 1",
			candidateQuery: "SELECT 1",
			indexes: [],
			scenarios: [],
			checks,
			verdict: { decision, reason: "" },
		};

		return JSON.stringify(successEnvelope("verify", result, undefined));
	}

	test("a verify defect passes on its verdict and its failed checks; a keep where reject is expected is a false keep", () => {
		const keep = judge(PLANTED, 0, verifyOutput("keep", []));

		expect(judge(PLANTED, 0, verifyOutput("reject", ["no_regression"])).pass).toBe(true);
		expect(judge(PLANTED, 0, verifyOutput("reject", ["same_rows"])).reasons).toEqual([
			"verify check no_regression did not fail",
		]);
		expect(keep.verdict).toBe("keep");
		expect(score([keep], [PLANTED]).falseKeeps).toBe(1);
	});
});

describe("runner on the pg18 eval container", () => {
	let server: HypopgServer | undefined;
	let url = "";

	beforeAll(async () => {
		server = startHypopgContainer("khazad-eval-test-pg18");
		url = await loadEvalDatabase(server.url);
	}, 300_000);

	afterAll(() => {
		server?.stop();
	}, CONTAINER_STOP_TIMEOUT);

	test(
		"each defect run twice yields the same rule ids and the same finding fingerprints",
		async () => {
			const structural = (result: DefectResult) => result.found.filter((rule) => !NOISY_RULES.includes(rule));
			const differing: string[] = [];
			let fingerprinted = 0;

			for (const defect of DEFECTS) {
				const first = await runDefect(defect, url);
				const second = await runDefect(defect, url);

				expect(first.pass).toBe(true);
				expect(second.pass).toBe(true);

				fingerprinted += first.fingerprints?.length ?? 0;

				if (first.fingerprints?.join() !== second.fingerprints?.join())
					differing.push(
						`${defect.id}: fingerprints ${first.fingerprints?.join()} then ${second.fingerprints?.join()}`,
					);

				if (structural(first).join() !== structural(second).join())
					differing.push(`${defect.id}: ${structural(first).join()} then ${structural(second).join()}`);
			}

			expect(differing).toEqual([]);
			expect(fingerprinted).toBeGreaterThan(0);
		},
		DEFECTS.length * TWO_RUNS_TIMEOUT,
	);

	test("dropping the eval database also drops the role the security defects created", async () => {
		const admin = server?.url ?? "";
		const roles = async () => {
			const client = new SQL({ url: admin, max: 1 });

			try {
				return await client.unsafe("SELECT 1 FROM pg_roles WHERE rolname = 'khazad_eval_app'");
			} finally {
				await client.close();
			}
		};

		await loadEvalDatabase(admin);

		expect(await roles()).toHaveLength(1);

		await dropEvalDatabase(admin);

		expect(await roles()).toHaveLength(0);

		await loadEvalDatabase(admin);
	}, 120_000);

	test("the eval database is recreated when the bench made it, refused when it did not", async () => {
		const admin = server?.url ?? "";
		const evalUrl = await loadEvalDatabase(admin);

		await commitSql(admin, "DROP DATABASE khazad_eval WITH (FORCE)");
		await commitSql(admin, "CREATE DATABASE khazad_eval");

		await expect(loadEvalDatabase(admin)).rejects.toThrow("not created by the bench");

		await commitSql(admin, "DROP DATABASE khazad_eval WITH (FORCE)");

		expect(await loadEvalDatabase(admin)).toBe(evalUrl);
	}, 120_000);
});
