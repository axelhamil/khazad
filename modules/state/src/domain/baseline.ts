import { isSecurityRule, type RuleId } from "@packages/contract/rule-ids";
import type { TrackedFinding } from "./diff.ts";

export interface RunFinding extends TrackedFinding {
	statement?: string;
}

export interface RunSnapshot {
	command: string;
	findings: readonly RunFinding[];
	statements: readonly string[];
}

interface BaselineFinding {
	fingerprint: string;
	rule: RuleId;
	acceptedAt: string;
	buffers?: number;
}

interface BaselineFine {
	fingerprint: string;
	checkedAt: string;
}

export interface BaselineContent {
	findings: BaselineFinding[];
	fine: BaselineFine[];
}

export interface Change {
	content: BaselineContent;
	changed: number;
}

export function acceptFindings(baseline: BaselineContent, findings: readonly RunFinding[], acceptedAt: string): Change {
	const known = new Set(baseline.findings.map((entry) => entry.fingerprint));
	const added = uniqueBy(findings, (finding) => finding.fingerprint)
		.filter((finding) => !known.has(finding.fingerprint))
		.map((finding) => ({
			fingerprint: finding.fingerprint,
			rule: finding.rule,
			acceptedAt,
			...(finding.buffers === undefined ? {} : { buffers: finding.buffers }),
		}));

	return {
		content: { ...baseline, findings: [...baseline.findings, ...added] },
		changed: added.length,
	};
}

export function acceptFineStatements(baseline: BaselineContent, run: RunSnapshot, checkedAt: string): Change {
	const known = new Set(baseline.fine.map((entry) => entry.fingerprint));
	const added = fineStatements(run)
		.filter((statement) => !known.has(statement))
		.map((fingerprint) => ({ fingerprint, checkedAt }));

	return {
		content: { ...baseline, fine: [...baseline.fine, ...added] },
		changed: added.length,
	};
}

export function pruneBaseline(baseline: BaselineContent, run: RunSnapshot): Change {
	const isSecurityRun = run.command === "security";
	const reproduced = new Set(run.findings.map((finding) => finding.fingerprint));
	const fine = new Set(fineStatements(run));
	const findings = baseline.findings.filter(
		(entry) => reproduced.has(entry.fingerprint) || isSecurityRule(entry.rule) !== isSecurityRun,
	);
	const stillFine = isSecurityRun ? baseline.fine : baseline.fine.filter((entry) => fine.has(entry.fingerprint));

	return {
		content: { findings, fine: stillFine },
		changed: baseline.findings.length - findings.length + baseline.fine.length - stillFine.length,
	};
}

function fineStatements(run: RunSnapshot): string[] {
	const withFinding = new Set(run.findings.map((finding) => finding.statement));

	return [...new Set(run.statements)].filter((statement) => !withFinding.has(statement));
}

function uniqueBy<T>(items: readonly T[], key: (item: T) => string): T[] {
	return [...new Map(items.map((item) => [key(item), item])).values()];
}
