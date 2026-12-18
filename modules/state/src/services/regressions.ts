import { RULE_IDS } from "@packages/contract/rule-ids";
import type { CommandFinding } from "@packages/kit/command";
import { DEFAULT_TOLERANCE_PERCENT, isWorse } from "../domain/diff.ts";
import { readBaseline } from "../infrastructure/state-files.ts";

/** A finding `--fail-on new` objects to, and why. */
export interface Regression {
	finding: CommandFinding;
	reason: "new" | "worsened";
}

/**
 * The findings of a run that the baseline does not cover: not accepted (or with no fingerprint, so
 * unacceptable), or accepted but with buffers beyond `DEFAULT_TOLERANCE_PERCENT` and the buffer floor
 * of the buffers recorded at acceptance. Contract: no baseline file means every finding is new.
 */
export function regressionsOf(dir: string, findings: readonly CommandFinding[]): Regression[] {
	const accepted = new Map(readBaseline(dir).findings.map((entry) => [entry.fingerprint, entry]));

	return findings.flatMap((finding): Regression[] => {
		const entry = finding.fingerprint ? accepted.get(finding.fingerprint) : undefined;

		if (!entry || !RULE_IDS.some((id) => id === finding.rule)) return [{ finding, reason: "new" }];

		return isWorse(entry.buffers, finding.buffers, DEFAULT_TOLERANCE_PERCENT) ? [{ finding, reason: "worsened" }] : [];
	});
}
