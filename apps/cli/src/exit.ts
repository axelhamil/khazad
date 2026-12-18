import { EXIT } from "@packages/contract/exit-codes";
import { RULE_IDS } from "@packages/contract/rule-ids";
import type { ContractFinding } from "@packages/contract/sarif";
import type { CommandFinding, CommandOutput } from "@packages/kit/command";
import { errorKind, UsageError } from "@packages/kit/errors";

/** The findings of a run that the baseline does not cover, as `--fail-on new` judges them. */
export type Regressions = (findings: readonly CommandFinding[]) => readonly unknown[];

/** Decides whether the findings of a run reach `--fail-on`. */
export type FailOn = (findings: readonly CommandFinding[]) => boolean;

const KNOWN_RULES = new Set<string>(RULE_IDS);

/**
 * Reads `--fail-on`: `none` never fails, `any` fails on any finding, `new` fails when `regressions`
 * returns something (a finding the baseline does not cover), a comma list of rule ids fails
 * when one of them is found. Contract: throws a UsageError naming the unknown ids and listing the valid ones.
 */
export function parseFailOn(raw: string, regressions: Regressions): FailOn {
	if (raw === "none") return () => false;

	if (raw === "any") return (findings) => findings.length > 0;

	if (raw === "new") return (findings) => regressions(findings).length > 0;

	const rules = raw
		.split(",")
		.map((rule) => rule.trim())
		.filter((rule) => rule !== "");
	const unknown = rules.filter((rule) => !KNOWN_RULES.has(rule));

	if (rules.length === 0 || unknown.length > 0)
		throw new UsageError(
			`--fail-on expects none, any, new or rule ids separated by commas (unknown: ${unknown.map((rule) => `"${rule}"`).join(", ") || "empty"}). Valid ids: ${RULE_IDS.join(", ")}.`,
		);

	const wanted = new Set(rules);

	return (findings) => findings.some((finding) => wanted.has(finding.rule));
}

/** Every finding a command output reports, the only ones `--fail-on` sees. */
export function findingsOf(output: CommandOutput): readonly CommandFinding[] {
	return output.findings ?? [];
}

/** The findings of a run with a known rule id, in the shape `toSarif` reads. */
export function contractFindings(findings: readonly CommandFinding[]): ContractFinding[] {
	return findings.flatMap((finding) => {
		const rule = RULE_IDS.find((id) => id === finding.rule);

		return rule ? [{ rule, hint: finding.hint, location: finding.location }] : [];
	});
}

/** Exit code of a failed run: 2 for usage, 3 for a refused target, 4 for a database or runtime error. */
export function exitCodeOf(error: unknown): typeof EXIT.usage | typeof EXIT.unsafeTarget | typeof EXIT.error {
	const kind = errorKind(error);

	if (kind === "usage") return EXIT.usage;

	if (kind === "unsafe_target") return EXIT.unsafeTarget;

	return EXIT.error;
}
