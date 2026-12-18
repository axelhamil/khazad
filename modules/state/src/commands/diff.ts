import type { CommandResult } from "@packages/contract/outputs";
import { type Command, stringOption } from "@packages/kit/command";
import { UsageError } from "@packages/kit/errors";
import { DEFAULT_TOLERANCE_PERCENT } from "../domain/diff.ts";
import { resolveStateDir } from "../infrastructure/state-dir.ts";
import { diffRuns, type RunDiff } from "../services/run-diff.ts";

/**
 * `khazad diff <from> <to>`: what changed between two recorded runs, by fingerprint. Its findings are
 * the new and worsened ones, so `--fail-on` gates on them. Reads files only, never opens a session.
 */
export const diffCommand: Command<unknown> = {
	name: "diff",
	usage: "diff <from> <to> [--tolerance PERCENT] [--state-dir DIR]",
	summary: "compare two recorded runs: new, fixed, worsened and unchanged findings",
	options: {
		tolerance: { type: "string", default: String(DEFAULT_TOLERANCE_PERCENT) },
		"state-dir": { type: "string" },
	},
	help: [
		"  from, to          a run id of .khazad/runs.jsonl, last (its last line) or baseline (the accepted findings)",
		"  new / fixed       fingerprint present in `to` only / in `from` only",
		`  worsened          same fingerprint, shared hit + read up by more than --tolerance percent (default ${DEFAULT_TOLERANCE_PERCENT}) and by at least 100 buffers;`,
		"                    findings with no recorded buffers are never worsened: identity decides first, buffers second",
		"  verdicts          worsened when `to` holds more rejected compare verdicts than `from` (not read from baseline)",
		"  --fail-on         the new and worsened findings are the diff's findings: `diff baseline last --fail-on any`",
		"  --state-dir DIR   state directory (config state.dir; default .khazad at the git root)",
		"  no database: nothing is measured or opened",
	].join("\n"),
	run: async ({ values, positionals, cwd }) => {
		const [from, to] = positionals;

		if (!from || !to || positionals.length > 2) throw new UsageError("diff expects two runs: khazad diff <from> <to>.");

		const result = diffRuns(
			resolveStateDir(cwd, stringOption(values, "state-dir")),
			from,
			to,
			tolerance(stringOption(values, "tolerance")),
		);

		return {
			text: diffText(result),
			json: result satisfies CommandResult<"diff">,
			findings: [
				...result.new.map((entry) => ({ ...entry, hint: "new since the first run" })),
				...result.worsened.map((entry) => ({
					fingerprint: entry.fingerprint,
					rule: entry.rule,
					buffers: entry.after,
					hint: `worsened: ${entry.before} to ${entry.after} buffers`,
				})),
			],
		};
	},
};

function tolerance(raw: string | undefined): number {
	const value = Number(raw);

	if (raw === undefined || raw.trim() === "" || !Number.isFinite(value) || value < 0)
		throw new UsageError(`--tolerance expects a percentage of 0 or more, got "${raw}".`);

	return value;
}

function diffText(diff: RunDiff): string {
	const lines = [
		...diff.warnings.map((warning) => `warning: ${warning}`),
		`diff ${diff.from.ref} (${diff.from.id}) -> ${diff.to.ref} (${diff.to.id}): ${diff.new.length} new, ${diff.fixed.length} fixed, ${diff.worsened.length} worsened, ${diff.unchanged.length} unchanged (tolerance ${diff.tolerancePercent} %)`,
		...diff.new.map((entry) => `  new       ${entry.fingerprint} ${entry.rule}${buffersOf(entry.buffers)}`),
		...diff.worsened.map(
			(entry) => `  worsened  ${entry.fingerprint} ${entry.rule} (${entry.before} -> ${entry.after} buffers)`,
		),
		...diff.fixed.map((entry) => `  fixed     ${entry.fingerprint} ${entry.rule}`),
	];

	if (diff.verdicts.worsened) lines.push("  verdicts  more rejected verdicts than before");

	return lines.join("\n");
}

function buffersOf(buffers: number | undefined): string {
	return buffers === undefined ? "" : ` (${buffers} buffers)`;
}
