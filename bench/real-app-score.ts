import { EXIT, type ExitCode } from "@packages/contract/exit-codes";
import type { RuleId } from "@packages/contract/rule-ids";

/** One finding of a real app run, keyed by the run id, its rule and what it names (a plan node, a constraint, file:line). */
export interface ObservedFinding {
	run: string;
	rule: RuleId;
	object: string;
}

/**
 * A defect found by reading the app's code, before and apart from khazad: the run that must show it, the rules that
 * count as detecting it, the object they must name, and why it is a defect. `knownMiss` says why khazad does not
 * detect it today: the miss is reported, never hidden, and does not fail the run.
 */
export interface LabeledDefect {
	id: string;
	run: string;
	rules: RuleId[];
	object: string;
	why: string;
	knownMiss?: string;
}

/** A finding khazad reports that reading the code proves wrong, with the reason: counted, reported, not failing. */
interface KnownFalseAlarm {
	run: string;
	rule: RuleId;
	object: string;
	why: string;
}

/** The hand labeled set of the real app: its defects and the false alarms already classified. */
export interface RealAppLabels {
	defects: LabeledDefect[];
	falseAlarms: KnownFalseAlarm[];
}

/**
 * The real app score: labeled defects detected out of all, the misses (`regressions` are the misses not labeled as
 * known), the known false alarms seen, the findings no label explains (`newFindings`), labels the run contradicts
 * (`staleLabels`), and the precision of the distinct findings (those that detect a defect, over all).
 */
export interface RealAppScore {
	detected: number;
	total: number;
	misses: LabeledDefect[];
	regressions: LabeledDefect[];
	knownFalseAlarms: number;
	newFindings: ObservedFinding[];
	staleLabels: string[];
	findings: number;
	precision: number;
}

/** Scores the distinct findings of a real app run against its hand labeled set. Pure. */
export function scoreRealApp(labels: RealAppLabels, observed: readonly ObservedFinding[]): RealAppScore {
	const findings = distinct(observed);
	const detects = (defect: LabeledDefect) => findings.some((finding) => isEvidenceOf(finding, defect));
	const misses = labels.defects.filter((defect) => !detects(defect));
	const truePositives = findings.filter((finding) => labels.defects.some((defect) => isEvidenceOf(finding, defect)));
	const knownFalse = findings.filter((finding) => labels.falseAlarms.some((alarm) => sameFinding(finding, alarm)));

	return {
		detected: labels.defects.length - misses.length,
		total: labels.defects.length,
		misses,
		regressions: misses.filter((defect) => defect.knownMiss === undefined),
		knownFalseAlarms: knownFalse.length,
		newFindings: findings.filter((finding) => !truePositives.includes(finding) && !knownFalse.includes(finding)),
		staleLabels: staleLabels(labels, findings, detects),
		findings: findings.length,
		precision: findings.length === 0 ? 1 : truePositives.length / findings.length,
	};
}

/**
 * The lines `pnpm eval:real` prints: each miss, known false alarm count, new finding and stale label, then the
 * score line; exit `1` (findings) on a new finding or a regression, else `0`.
 */
export function summarizeRealApp(score: RealAppScore): { lines: string[]; exitCode: ExitCode } {
	const falseAlarms = score.knownFalseAlarms + score.newFindings.length;
	const lines = [
		...score.misses.map((defect) =>
			defect.knownMiss ? `MISS ${defect.id} (known: ${defect.knownMiss})` : `REGRESSION ${defect.id}: not detected`,
		),
		...score.newFindings.map((finding) => `NEW ${finding.run}: ${finding.rule} on ${finding.object}`),
		...score.staleLabels.map((label) => `STALE ${label}`),
		`score: detected ${score.detected}/${score.total}, falseAlarms ${falseAlarms} (known ${score.knownFalseAlarms}, new ${score.newFindings.length}), precision ${score.precision.toFixed(2)}`,
	];
	const failed = score.newFindings.length > 0 || score.regressions.length > 0;

	return { lines, exitCode: failed ? EXIT.findings : EXIT.ok };
}

function isEvidenceOf(finding: ObservedFinding, defect: LabeledDefect): boolean {
	return finding.run === defect.run && finding.object === defect.object && defect.rules.includes(finding.rule);
}

function sameFinding(left: ObservedFinding, right: ObservedFinding): boolean {
	return left.run === right.run && left.rule === right.rule && left.object === right.object;
}

function distinct(observed: readonly ObservedFinding[]): ObservedFinding[] {
	return observed.filter((finding, index) => observed.findIndex((other) => sameFinding(other, finding)) === index);
}

function staleLabels(
	labels: RealAppLabels,
	findings: ObservedFinding[],
	detects: (defect: LabeledDefect) => boolean,
): string[] {
	const fixedMisses = labels.defects
		.filter((defect) => defect.knownMiss !== undefined && detects(defect))
		.map((defect) => `known miss ${defect.id} is detected now`);
	const goneAlarms = labels.falseAlarms
		.filter((alarm) => !findings.some((finding) => sameFinding(finding, alarm)))
		.map((alarm) => `false alarm ${alarm.run}: ${alarm.rule} on ${alarm.object} is not reported any more`);

	return [...fixedMisses, ...goneAlarms];
}
