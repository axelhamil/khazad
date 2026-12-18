import type { CommandResult } from "@packages/contract/outputs";
import { type Command, defaultedOption } from "@packages/kit/command";
import { UsageError } from "@packages/kit/errors";
import { readRunFile } from "../infrastructure/run-file.ts";
import { REPORT_FORMATS, type ReportFormat, renderRun } from "../services/render-run.ts";

function parseFormat(value: string): ReportFormat {
	const format = REPORT_FORMATS.find((candidate) => candidate === value);

	if (!format) throw new UsageError(`--format must be one of ${REPORT_FORMATS.join(", ")}`);

	return format;
}

/**
 * `khazad report <run.json>`: renders a saved `--json` run as markdown, no database session.
 * A run ledger entry (KZD-02) is read the same way once it exists: it is the same envelope.
 */
export const reportCommand: Command<unknown> = {
	name: "report",
	usage: "report <run.json> [--format report|pr-comment]",
	summary: "render a saved --json run as a markdown report or a short PR comment",
	options: { format: { type: "string", default: "report" } },
	help: [
		"  run.json        the stdout of a khazad --json run: investigate, explain, compare, advise-index, drizzle or verify",
		"  --format report      summary, findings by severity, statements with plan excerpts, proposals with verdicts and",
		"                       Drizzle lines (default)",
		"  --format pr-comment  marker line for an upsert, collapsible sections, no plan excerpt, capped at 60000 bytes with",
		"                       a notice for what it leaves out",
		"  output          deterministic: the same run gives the same bytes; findings sort by severity (the SARIF level)",
		"  verify          the proposed verdict and the sql-verifier's, or unverified when the run carries none",
		"  literals        the report copies queries and plan excerpts as the run recorded them: they can hold query literals",
		"  no database: nothing is measured or opened",
	].join("\n"),
	run: async ({ values, positionals, cwd }) => {
		const [path, ...extra] = positionals;

		if (!path || extra.length > 0) throw new UsageError(`usage: khazad ${reportCommand.usage}`);

		const format = parseFormat(defaultedOption(values, "format"));
		const output = renderRun(readRunFile(path, cwd), format);

		return { text: output.markdown, json: output satisfies CommandResult<"report"> };
	},
};
