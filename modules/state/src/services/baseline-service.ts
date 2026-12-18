import { type Baseline, STATE_VERSION } from "@packages/contract/state";
import { UsageError } from "@packages/kit/errors";
import { acceptFindings, acceptFineStatements, pruneBaseline } from "../domain/baseline.ts";
import { readBaseline, readLedger, writeBaseline } from "../infrastructure/state-files.ts";

/** What a baseline action did: the baseline as stored now, how many entries it changed, ledger warnings. */
export interface BaselineResult {
	changed: number;
	baseline: Baseline;
	warnings: string[];
}

const NO_RUN = "no recorded run: run a command with --record first (it appends to runs.jsonl).";

/** Contents of the baseline; reads only. */
export function listBaseline(dir: string): BaselineResult {
	return { changed: 0, baseline: readBaseline(dir), warnings: [] };
}

/**
 * Accepts the findings of the last recorded run: the one named by `fingerprint`, or all of them
 * (plus the statements it measured with no finding) with `fingerprint` undefined.
 * Contract: a fingerprint absent from the last run is a UsageError; accepting twice changes nothing.
 */
export function acceptInBaseline(dir: string, fingerprint: string | undefined, acceptedAt: string): BaselineResult {
	const { run, warnings } = lastRun(dir);
	const current = readBaseline(dir);
	const wanted = fingerprint ? run.findings.filter((finding) => finding.fingerprint === fingerprint) : run.findings;

	if (fingerprint && wanted.length === 0)
		throw new UsageError(`${fingerprint} is not in the last recorded run (${run.id}): run khazad again with --record.`);

	const findings = acceptFindings(current, wanted, acceptedAt);
	const fine = fingerprint ? undefined : acceptFineStatements(findings.content, run, acceptedAt);

	return store(dir, fine?.content ?? findings.content, findings.changed + (fine?.changed ?? 0), warnings);
}

/**
 * Drops the entries the last recorded run no longer reproduces: findings it does not report and
 * statements it no longer measured fine. Contract: judged against that one run, so record it over the
 * same scope as the baseline.
 */
export function pruneInBaseline(dir: string): BaselineResult {
	const { run, warnings } = lastRun(dir);
	const pruned = pruneBaseline(readBaseline(dir), run);

	return store(dir, pruned.content, pruned.changed, warnings);
}

function store(dir: string, content: Pick<Baseline, "findings" | "fine">, changed: number, warnings: string[]) {
	const baseline: Baseline = { schemaVersion: STATE_VERSION, ...content };

	if (changed > 0) writeBaseline(dir, baseline);

	return { changed, baseline, warnings };
}

function lastRun(dir: string) {
	const { runs, warnings } = readLedger(dir);
	const run = runs.at(-1);

	if (!run) throw new UsageError(NO_RUN);

	return { run, warnings };
}
