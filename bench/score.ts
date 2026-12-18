import type { RuleId } from "@packages/contract/rule-ids";
import { DEFECTS, type Defect, objectKey } from "./defects.ts";

/** The advisor's winning index: its key column names in order and its verdict. */
export interface AdvisorWinner {
	columns: string[];
	decision: string;
}

/**
 * What one defect run showed: the rule ids found, the `rule on object` keys of its findings, the compare or verify verdict,
 * the failed verify checks, the advisor winner, the exit code and why it failed.
 */
export interface DefectResult {
	id: string;
	found: RuleId[];
	nodes?: string[];
	fingerprints?: string[];
	objects?: string[];
	verdict?: string;
	failedChecks?: string[];
	winner?: AdvisorWinner;
	exitCode: number;
	pass: boolean;
	reasons: string[];
}

/** The eval score: planted defects detected out of the planted ones, rules and finding nodes a control forbids, wrong keeps. */
export interface Score {
	detected: number;
	total: number;
	falseAlarms: number;
	falseKeeps: number;
}

/**
 * Scores a run of the manifest: a planted defect (one expecting rules, failed verify checks, flagged objects, an
 * audit section or an advisor winner) counts as detected when it passed; every rule found that its defect lists
 * in `absentRules`, every node it lists in `absentNodes`, every failed check it lists in `passedChecks` and every
 * finding on a `notFlagged` object is a false alarm; a `keep` verdict where a `reject` was expected, or an advisor winner where none should win,
 * is a false keep (the reverse is a plain failure).
 */
export function score(results: readonly DefectResult[], defects: readonly Defect[] = DEFECTS): Score {
	const planted = defects.filter(isPlanted);
	const judged = results.map((result) => ({ result, defect: defectOf(result, defects) }));

	return {
		detected: judged.filter(({ result, defect }) => isPlanted(defect) && result.pass).length,
		total: planted.length,
		falseAlarms: judged.reduce((sum, { result, defect }) => sum + falseAlarmsOf(result, defect), 0),
		falseKeeps: judged.filter(({ result, defect }) => isFalseKeep(result, defect)).length,
	};
}

function isPlanted(defect: Defect): boolean {
	return (
		(defect.expect.rules?.length ?? 0) > 0 ||
		(defect.expect.failedChecks?.length ?? 0) > 0 ||
		(defect.expect.flagged?.length ?? 0) > 0 ||
		defect.expect.auditSection !== undefined ||
		defect.expect.winnerColumns !== undefined
	);
}

function defectOf(result: DefectResult, defects: readonly Defect[]): Defect {
	const defect = defects.find((candidate) => candidate.id === result.id);

	if (!defect) throw new Error(`result for unknown defect "${result.id}"`);

	return defect;
}

function falseAlarmsOf(result: DefectResult, defect: Defect): number {
	const absent = defect.expect.absentRules ?? [];
	const absentNodes = defect.expect.absentNodes ?? [];
	const controls = (defect.expect.notFlagged ?? []).map(objectKey);
	const objects = result.objects ?? [];
	const passed: string[] = defect.expect.passedChecks ?? [];

	return (
		result.found.filter((rule) => absent.includes(rule)).length +
		(result.nodes ?? []).filter((node) => absentNodes.includes(node)).length +
		(result.failedChecks ?? []).filter((check) => passed.includes(check)).length +
		objects.filter((object) => controls.includes(object)).length
	);
}

function isFalseKeep(result: DefectResult, defect: Defect): boolean {
	if (defect.expect.noWinner) return result.winner !== undefined;

	return (defect.expect.verdict?.startsWith("reject") ?? false) && (result.verdict?.startsWith("keep") ?? false);
}
