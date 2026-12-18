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
	const diff: FindingsDiff = { new: [], fixed: [], worsened: [], unchanged: [] };

	for (const finding of current.values()) {
		const old = previous.get(finding.fingerprint);

		if (!old) diff.new.push(finding);
		else if (isWorse(old.buffers, finding.buffers, tolerancePercent))
			diff.worsened.push({
				fingerprint: finding.fingerprint,
				rule: finding.rule,
				before: old.buffers ?? 0,
				after: finding.buffers ?? 0,
			});
		else diff.unchanged.push(finding);
	}

	diff.fixed = [...previous.values()].filter((finding) => !current.has(finding.fingerprint));

	return diff;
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
