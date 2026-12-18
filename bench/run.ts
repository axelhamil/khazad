#!/usr/bin/env bun
import { join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { type Envelope, parseEnvelope } from "@packages/contract/envelope";
import { EXIT, type ExitCode } from "@packages/contract/exit-codes";
import { FindingSchema, outputSchemas } from "@packages/contract/outputs";
import type { RuleId } from "@packages/contract/rule-ids";
import { describeError, errorKind, UsageError } from "@packages/kit/errors";
import { isObject } from "@packages/kit/values";
import { assertLocalDatabase } from "@packages/pg/guard";
import { startHypopgContainer } from "@packages/test/hypopg-server";
import { DEFECTS, type Defect, NOISY_RULES, objectKey } from "./defects.ts";
import { loadEvalDatabase } from "./eval-database.ts";
import { type AdvisorWinner, type DefectResult, score } from "./score.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "apps", "cli", "src", "main.ts");
const CONTAINER = "khazad-eval-pg18";

type Finding = ReturnType<typeof FindingSchema.parse>;

/**
 * Runs one defect through the khazad binary, as a user would, with `--url` and `--json`, and judges
 * its output against the manifest; a failed run also gets the first stderr line of khazad as a reason.
 */
export async function runDefect(defect: Defect, url: string): Promise<DefectResult> {
	const run = Bun.spawn(["bun", CLI, defect.command, ...defect.args, "--url", url, "--json"], {
		cwd: ROOT,
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(run.stdout).text(),
		new Response(run.stderr).text(),
		run.exited,
	]);
	const result = judge(defect, exitCode, stdout);
	const firstError = stderr.split("\n").find((line) => line.trim() !== "");

	if (result.pass || !firstError) return result;

	return { ...result, reasons: [...result.reasons, `stderr: ${firstError}`] };
}

/**
 * Judges one run on rule ids, finding locations, nodes and objects, audit fixes, audit sections and verdicts only, never timings or
 * buffer counts: it passes when khazad exited `0` with a valid success envelope that meets every
 * expectation. A location is resolved from the repo root, the working directory of `runDefect`.
 */
export function judge(defect: Defect, exitCode: number, stdout: string): DefectResult {
	const envelope = readEnvelope(stdout);
	const result = envelope?.ok === true ? envelope.result : undefined;
	const findings = findingsIn(result);
	const found = [...new Set(findings.map((finding) => finding.rule))].sort();
	const nodes = [...new Set(findings.map((finding) => finding.node))].sort();
	const objects = [...new Set(findings.map(({ rule, node }) => objectKey({ rule, object: node })))].sort();
	const verdict = verdictIn(result);
	const failedChecks = failedChecksIn(result);
	const winner = winnerIn(result);
	const reasons = [
		...(exitCode === EXIT.ok ? [] : [`exit code ${exitCode}`]),
		...envelopeReasons(envelope),
		...(result === undefined ? [] : expectationReasons(defect, result, found, verdict)),
		...(result === undefined ? [] : checkReasons(defect, failedChecks)),
		...(result === undefined ? [] : advisorReasons(defect, result, winner)),
		...(result === undefined ? [] : locationReasons(defect, findings)),
		...(result === undefined ? [] : nodeReasons(defect, nodes)),
		...(result === undefined ? [] : fixReasons(defect, result)),
		...(result === undefined ? [] : objectReasons(defect, objects)),
	];

	return {
		id: defect.id,
		found,
		nodes,
		fingerprints: fingerprintsIn(findings),
		failedChecks,
		objects,
		verdict,
		winner,
		exitCode,
		pass: reasons.length === 0,
		reasons,
	};
}

/** The lines the runner prints, `PASS id` or `FAIL id: reasons` then the score, and its exit code. */
export function summarize(
	results: readonly DefectResult[],
	defects: readonly Defect[] = DEFECTS,
): { lines: string[]; exitCode: ExitCode } {
	const total = score(results, defects);
	const lines = results.map((result) =>
		result.pass ? `PASS ${result.id}` : `FAIL ${result.id}: ${result.reasons.join("; ")}`,
	);
	const failed = results.some((result) => !result.pass) || total.falseKeeps > 0;

	lines.push(
		`score: detected ${total.detected}/${total.total}, falseAlarms ${total.falseAlarms}, falseKeeps ${total.falseKeeps}`,
	);

	return { lines, exitCode: failed ? EXIT.findings : EXIT.ok };
}

function readEnvelope(stdout: string): Envelope | undefined {
	try {
		return parseEnvelope(JSON.parse(stdout));
	} catch {
		return undefined;
	}
}

function envelopeReasons(envelope: Envelope | undefined): string[] {
	if (!envelope) return ["no valid --json envelope on stdout"];

	if (!envelope.ok) return [`khazad failed: ${envelope.error?.message ?? "no error message"}`];

	return [];
}

function expectationReasons(defect: Defect, result: unknown, found: RuleId[], verdict: string | undefined): string[] {
	const { rules = [], absentRules = [], auditSection, verdict: expected } = defect.expect;
	const section = auditSection && isObject(result) ? result[auditSection] : undefined;

	return [
		...rules.filter((rule) => !found.includes(rule)).map((rule) => `missing rule ${rule}`),
		...absentRules.filter((rule) => found.includes(rule)).map((rule) => `unexpected rule ${rule}`),
		...(auditSection && !(Array.isArray(section) && section.length > 0)
			? [`audit section ${auditSection} is empty`]
			: []),
		...(expected && verdict !== expected ? [`verdict ${verdict ?? "none"} where ${expected} was expected`] : []),
	];
}

function checkReasons(defect: Defect, failedChecks: string[] | undefined): string[] {
	const expected = defect.expect.failedChecks ?? [];

	return expected
		.filter((check) => !(failedChecks ?? []).includes(check))
		.map((check) => `verify check ${check} did not fail`);
}

function objectReasons(defect: Defect, objects: string[]): string[] {
	const { flagged = [], notFlagged = [] } = defect.expect;

	return [
		...flagged.filter((item) => !objects.includes(objectKey(item))).map((item) => `missing ${objectKey(item)}`),
		...notFlagged.filter((item) => objects.includes(objectKey(item))).map((item) => `unexpected ${objectKey(item)}`),
	];
}

function advisorReasons(defect: Defect, result: unknown, winner: AdvisorWinner | undefined): string[] {
	const { winnerColumns, noWinner } = defect.expect;

	if (!winnerColumns && !noWinner) return [];

	if (!outputSchemas["advise-index"].safeParse(result).success) return ["no advise-index result"];

	if (noWinner) return winner ? [`unexpected winner (${winner.columns.join(", ")}): no candidate should win`] : [];

	const expected = winnerColumns?.join(", ");

	if (!winner) return [`no winner where (${expected}) was expected`];

	const exact = expected === undefined || winner.columns.join(", ") === expected;

	return [
		...(exact ? [] : [`winner (${winner.columns.join(", ")}) where (${expected}) was expected`]),
		...(winner.decision === "keep" ? [] : [`winner verdict ${winner.decision} where keep was expected`]),
	];
}

function locationReasons(defect: Defect, findings: Finding[]): string[] {
	const expected = defect.expect.location;

	if (!expected) return [];

	const located = findings.some(
		(finding) =>
			finding.rule === expected.rule &&
			finding.location !== undefined &&
			resolve(ROOT, finding.location.file) === expected.file &&
			finding.location.line === expected.line,
	);

	return located ? [] : [`no ${expected.rule} finding at ${relative(ROOT, expected.file)}:${expected.line}`];
}

function nodeReasons(defect: Defect, nodes: string[]): string[] {
	const { nodes: expected = [], absentNodes = [] } = defect.expect;

	return [
		...expected.filter((node) => !nodes.includes(node)).map((node) => `no finding on ${node}`),
		...absentNodes.filter((node) => nodes.includes(node)).map((node) => `unexpected finding on ${node}`),
	];
}

function fixReasons(defect: Defect, result: unknown): string[] {
	const expected = defect.expect.fix;

	if (!expected) return [];

	const audit = outputSchemas.audit.safeParse(result);
	const found = audit.success ? audit.data.findings?.find((finding) => finding.node === expected.node) : undefined;

	return found?.fix === expected.line
		? []
		: [`${expected.node} fix is ${found?.fix ?? "missing"}, not ${expected.line}`];
}

function fingerprintsIn(findings: Finding[]): string[] {
	const fingerprints = findings
		.filter((finding) => !NOISY_RULES.includes(finding.rule))
		.flatMap((finding) => (finding.fingerprint ? [finding.fingerprint] : []));

	return [...new Set(fingerprints)].sort();
}

/** Every finding under a `findings` array of the result. */
function findingsIn(value: unknown): Finding[] {
	const findings: Finding[] = [];
	const visit = (node: unknown, key?: string): void => {
		if (Array.isArray(node)) {
			for (const item of node) {
				const finding = key === "findings" ? FindingSchema.safeParse(item) : undefined;

				if (finding?.success) findings.push(finding.data);
				else visit(item);
			}

			return;
		}

		if (isObject(node)) for (const [child, inner] of Object.entries(node)) visit(inner, child);
	};

	visit(value);

	return findings;
}

function winnerIn(result: unknown): AdvisorWinner | undefined {
	const advice = outputSchemas["advise-index"].safeParse(result);
	const winner = advice.success ? advice.data.winner : undefined;

	if (!winner) return undefined;

	return { columns: winner.candidate.columns.map(({ name }) => name), decision: winner.verdict.decision };
}

function verdictIn(result: unknown): string | undefined {
	const compare = outputSchemas.compare.safeParse(result);

	if (compare.success) return compare.data.verdict.decision;

	const verify = outputSchemas.verify.safeParse(result);

	return verify.success ? verify.data.verdict.decision : undefined;
}

function failedChecksIn(result: unknown): string[] | undefined {
	const verify = outputSchemas.verify.safeParse(result);

	if (!verify.success) return undefined;

	return [...new Set(verify.data.checks.filter((check) => check.status === "fail").map((check) => check.check))].sort();
}

async function main(argv: string[]): Promise<ExitCode> {
	const { url, only } = parseOptions(argv);
	const defects = DEFECTS.filter((defect) => only === undefined || defect.id === only);

	if (defects.length === 0)
		throw new UsageError(`--only "${only}" names no defect: ${DEFECTS.map((defect) => defect.id).join(", ")}`);

	if (url) assertLocalDatabase(url);

	const server = url ? { url, stop: () => {} } : startHypopgContainer(CONTAINER);

	try {
		const evalUrl = await loadEvalDatabase(server.url);
		const results: DefectResult[] = [];

		for (const defect of defects) results.push(await runDefect(defect, evalUrl));

		const { lines, exitCode } = summarize(results, defects);

		process.stdout.write(`${lines.join("\n")}\n`);

		return exitCode;
	} finally {
		server.stop();
	}
}

function parseOptions(argv: string[]): { url?: string; only?: string } {
	try {
		const { values } = parseArgs({
			args: argv,
			options: { url: { type: "string" }, only: { type: "string" } },
			strict: true,
		});

		return values;
	} catch (error) {
		throw new UsageError(`${describeError(error)}\nusage: bun run bench:run [--url URL] [--only id]`);
	}
}

function exitCodeOf(error: unknown): ExitCode {
	const kind = errorKind(error);

	if (kind === "usage") return EXIT.usage;

	if (kind === "unsafe_target") return EXIT.unsafeTarget;

	return EXIT.error;
}

if (import.meta.main)
	process.exitCode = await main(Bun.argv.slice(2)).catch((error: unknown) => {
		process.stderr.write(`bench: ${describeError(error)}\n`);

		return exitCodeOf(error);
	});
