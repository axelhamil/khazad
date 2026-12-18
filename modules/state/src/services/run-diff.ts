import { BASELINE_FILE, STATE_VERSION } from "@packages/contract/state";
import { UsageError } from "@packages/kit/errors";
import { diffFindings, type FindingsDiff, type TrackedFinding, verdictsWorsened } from "../domain/diff.ts";
import { readBaseline, readLedger } from "../infrastructure/state-files.ts";

/** A run as `diff` compares it: where it came from, its findings, and its verdicts when it has some. */
interface RunView {
	ref: string;
	id: string;
	findings: TrackedFinding[];
	verdicts?: string[];
}

/** What `diff` reports: both sides, the finding changes, the verdict trend, ledger warnings. */
export interface RunDiff extends FindingsDiff {
	from: Pick<RunView, "ref" | "id">;
	to: Pick<RunView, "ref" | "id">;
	tolerancePercent: number;
	verdicts: { before: string[]; after: string[]; worsened: boolean };
	warnings: string[];
}

/**
 * Compares two runs of the ledger, each given as a run id, `last` (the last line) or `baseline`
 * (the accepted findings of baseline.json). Contract: an unknown ref is a UsageError naming the
 * valid ones; findings match by fingerprint, so only a finding with a fingerprint is compared.
 */
export function diffRuns(dir: string, from: string, to: string, tolerancePercent: number): RunDiff {
	const { runs, warnings } = readLedger(dir);
	const before = resolveRun(dir, runs, from);
	const after = resolveRun(dir, runs, to);
	const changes = diffFindings(before.findings, after.findings, tolerancePercent);

	return {
		from: { ref: before.ref, id: before.id },
		to: { ref: after.ref, id: after.id },
		tolerancePercent,
		...changes,
		verdicts: {
			before: before.verdicts ?? [],
			after: after.verdicts ?? [],
			worsened: verdictsWorsened(before.verdicts, after.verdicts),
		},
		warnings,
	};
}

function resolveRun(dir: string, runs: ReturnType<typeof readLedger>["runs"], ref: string): RunView {
	if (ref === "baseline") return baselineView(dir);

	const run = ref === "last" ? runs.at(-1) : runs.find((candidate) => candidate.id === ref);

	if (!run)
		throw new UsageError(
			`no recorded run "${ref}": pass a run id of runs.jsonl, last or baseline (record runs with --record).`,
		);

	return {
		ref,
		id: run.id,
		findings: run.findings.map(({ fingerprint, rule, buffers }) => ({ fingerprint, rule, buffers })),
		verdicts: run.verdicts,
	};
}

function baselineView(dir: string): RunView {
	const baseline = readBaseline(dir);

	return {
		ref: "baseline",
		id: `${BASELINE_FILE} v${STATE_VERSION}`,
		findings: baseline.findings.map(({ fingerprint, rule, buffers }) => ({ fingerprint, rule, buffers })),
	};
}
