import type { Envelope } from "@packages/contract/envelope";
import type { CommandResult } from "@packages/contract/outputs";
import { renderReport } from "../domain/markdown-report.ts";
import { renderPrComment } from "../domain/pr-comment.ts";
import { modelOf } from "./report-model.ts";

export type ReportFormat = CommandResult<"report">["format"];

/** The formats `khazad report --format` accepts, the first one the default. */
export const REPORT_FORMATS: readonly ReportFormat[] = ["report", "pr-comment"];

/**
 * Renders a run envelope as markdown in one format.
 * Contract: deterministic, the same envelope gives the same bytes; `omitted` counts the findings the
 * PR comment size cap left out (always 0 for the full report); throws `UsageError` like `modelOf`.
 */
export function renderRun(envelope: Envelope, format: ReportFormat): CommandResult<"report"> {
	const model = modelOf(envelope);
	const base = { format, command: model.command, findings: model.findings.length };

	if (format === "report") return { ...base, omitted: 0, markdown: renderReport(model) };

	const comment = renderPrComment(model);

	return { ...base, omitted: comment.omitted, markdown: comment.markdown };
}
