import type { Envelope } from "@packages/contract/envelope";
import type { CommandResult } from "@packages/contract/outputs";
import { renderReport } from "../domain/markdown-report.ts";
import { renderPrComment } from "../domain/pr-comment.ts";
import { modelOf } from "./report-model.ts";

export type ReportFormat = CommandResult<"report">["format"];

export const REPORT_FORMATS: readonly ReportFormat[] = ["report", "pr-comment"];

export function renderRun(envelope: Envelope, format: ReportFormat): CommandResult<"report"> {
	const model = modelOf(envelope);
	const base = { format, command: model.command, findings: model.findings.length };

	if (format === "report") return { ...base, omitted: 0, markdown: renderReport(model) };

	const comment = renderPrComment(model);

	return { ...base, omitted: comment.omitted, markdown: comment.markdown };
}
