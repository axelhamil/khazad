import { describeError, KhazadError } from "@packages/kit/errors";
import type { DdlRenderer } from "../application/ports/ddl-renderer.port.ts";
import type { AuditAction, AuditFinding } from "../domain/audit-rules.ts";

export interface DrizzleTarget {
	repo: string;
	schema: string[];
}

export interface FixedFinding extends AuditFinding {
	fix?: string;
}

export async function withFixes(
	findings: AuditFinding[],
	renderer: DdlRenderer,
	target: DrizzleTarget | undefined,
): Promise<FixedFinding[]> {
	const fixed: FixedFinding[] = [];

	for (const finding of findings) fixed.push(await withFix(finding, renderer, target));

	return fixed;
}

async function withFix(
	finding: AuditFinding,
	renderer: DdlRenderer,
	target: DrizzleTarget | undefined,
): Promise<FixedFinding> {
	const { action } = finding;

	if (action?.kind === "drop_index") return { ...finding, fix: removal(action) };

	if (action?.kind !== "add_index") return finding;

	if (!target) return { ...finding, hint: `${finding.hint}; pass --repo DIR for the Drizzle index line` };

	return addition(finding, action, renderer, target);
}

function removal(action: Extract<AuditAction, { kind: "drop_index" }>): string {
	return `remove index("${action.index}") from the Drizzle table of ${action.table}, then run drizzle-kit generate`;
}

async function addition(
	finding: AuditFinding,
	action: Extract<AuditAction, { kind: "add_index" }>,
	renderer: DdlRenderer,
	target: DrizzleTarget,
): Promise<FixedFinding> {
	try {
		const rendered = await renderer.render({
			...target,
			candidate: {
				table: `${action.schema}.${action.table}`,
				columns: action.columns.map((name) => ({ name, order: "asc" })),
			},
			name: `${action.table}_${action.columns.join("_")}_idx`,
		});

		return rendered.drizzleLine ? { ...finding, fix: rendered.drizzleLine } : finding;
	} catch (error) {
		if (!(error instanceof KhazadError)) throw error;

		return { ...finding, hint: `${finding.hint}; no Drizzle line: ${describeError(error)}` };
	}
}
