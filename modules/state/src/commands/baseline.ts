import type { CommandResult } from "@packages/contract/outputs";
import { type Command, flagOption, stringOption } from "@packages/kit/command";
import { UsageError } from "@packages/kit/errors";
import type { Ui } from "@packages/tui/ui";
import { resolveStateDir } from "../infrastructure/state-dir.ts";
import { acceptInBaseline, type BaselineResult, listBaseline, pruneInBaseline } from "../services/baseline-service.ts";

const ACTIONS = ["accept", "list", "prune"] as const;

type Action = (typeof ACTIONS)[number];

/**
 * `khazad baseline accept|list|prune`: the findings a team accepted, kept in `.khazad/baseline.json`
 * (committable). Reads and writes files only, never opens a database session.
 */
export const baselineCommand: Command<unknown> = {
	name: "baseline",
	usage: "baseline accept <fingerprint>|--all-current | list | prune [--state-dir DIR]",
	summary: "accept findings into .khazad/baseline.json, list them, drop the ones no longer reproduced",
	options: { "all-current": { type: "boolean" }, "state-dir": { type: "string" } },
	help: [
		"  accept FINGERPRINT  accept one finding of the last recorded run (its `fingerprint` in --json output)",
		"  accept --all-current  accept every finding of the last recorded run, and the statements it measured with none",
		"  list                what the baseline holds",
		"  prune               drop the entries the last recorded run no longer reproduces (record it over the same scope)",
		"  --state-dir DIR     state directory (config state.dir; default .khazad at the git root)",
		"  the last recorded run is the last line of runs.jsonl, written by --record (or config state.record);",
		"  a truncated or unreadable line there is skipped and reported as a warning, never fatal",
		"  baseline.json holds fingerprints and rule ids only: commit it, ignore the rest of .khazad/ (init suggests the lines)",
		"  no database: nothing is measured or opened",
	].join("\n"),
	run: async ({ values, positionals, cwd, ui }) => {
		const action = actionOf(positionals[0]);
		const dir = resolveStateDir(cwd, stringOption(values, "state-dir"));
		const result = runAction(action, dir, positionals[1], flagOption(values, "all-current"));
		const json = {
			action,
			dir,
			changed: result.changed,
			baseline: result.baseline,
			warnings: result.warnings,
		} satisfies CommandResult<"baseline">;

		return { text: baselineText(json, ui), json };
	},
};

function actionOf(raw: string | undefined): Action {
	const action = ACTIONS.find((candidate) => candidate === raw);

	if (!action) throw new UsageError("baseline expects accept, list or prune.");

	return action;
}

function runAction(action: Action, dir: string, fingerprint: string | undefined, allCurrent: boolean): BaselineResult {
	if (action === "list") return listBaseline(dir);

	if (action === "prune") return pruneInBaseline(dir);

	if (!fingerprint && !allCurrent) throw new UsageError("baseline accept needs a fingerprint or --all-current.");

	if (fingerprint && allCurrent)
		throw new UsageError("baseline accept takes a fingerprint or --all-current, not both.");

	return acceptInBaseline(dir, fingerprint, new Date().toISOString());
}

function baselineText(result: CommandResult<"baseline">, ui: Ui): string {
	const { baseline } = result;
	const lines = [
		...result.warnings.map((warning) => ui.tone(`warning: ${warning}`, "warn")),
		`baseline ${result.dir}: ${baseline.findings.length} accepted findings, ${baseline.fine.length} statements checked fine${result.action === "list" ? "" : ` (${result.changed} changed)`}`,
		...baseline.findings.map((entry) => `  finding ${entry.fingerprint} ${entry.rule} (accepted ${entry.acceptedAt})`),
		...baseline.fine.map((entry) => `  fine    ${entry.fingerprint} (checked ${entry.checkedAt})`),
	];

	return lines.join("\n");
}
