import type { RuleId } from "@packages/contract/rule-ids";

export interface TrackedFinding {
	fingerprint: string;
	rule: RuleId;
	buffers?: number;
}

interface WorsenedFinding {
	fingerprint: string;
	rule: RuleId;
	before: number;
	after: number;
}

export interface FindingsDiff {
	new: TrackedFinding[];
	fixed: TrackedFinding[];
	worsened: WorsenedFinding[];
	unchanged: TrackedFinding[];
}

export const DEFAULT_TOLERANCE_PERCENT = 25;

const BUFFER_FLOOR = 100;

export function diffFindings(
	before: readonly TrackedFinding[],
	after: readonly TrackedFinding[],
	tolerancePercent: number,
): FindingsDiff {
	const previous = new Map(before.map((finding) => [finding.fingerprint, finding]));
	const current = new Map(after.map((finding) => [finding.fingerprint, finding]));
	const isWorsened = (finding: TrackedFinding) =>
		isWorse(previous.get(finding.fingerprint)?.buffers, finding.buffers, tolerancePercent);
	const known = [...current.values()].filter(({ fingerprint }) => previous.has(fingerprint));

	return {
		new: [...current.values()].filter(({ fingerprint }) => !previous.has(fingerprint)),
		fixed: [...previous.values()].filter(({ fingerprint }) => !current.has(fingerprint)),
		worsened: known.filter(isWorsened).map(({ fingerprint, rule, buffers }) => ({
			fingerprint,
			rule,
			before: previous.get(fingerprint)?.buffers ?? 0,
			after: buffers ?? 0,
		})),
		unchanged: known.filter((finding) => !isWorsened(finding)),
	};
}

export function isWorse(before: number | undefined, after: number | undefined, tolerancePercent: number): boolean {
	if (before === undefined || after === undefined) return false;

	return after - before >= BUFFER_FLOOR && after > before * (1 + tolerancePercent / 100);
}

export function verdictsWorsened(before: readonly string[] | undefined, after: readonly string[] | undefined): boolean {
	if (!before || !after) return false;

	return rejected(after) > rejected(before);
}

function rejected(verdicts: readonly string[]): number {
	return verdicts.filter((verdict) => verdict.startsWith("reject")).length;
}
