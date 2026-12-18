import { FindingSchema } from "@packages/contract/outputs";
import { isObject } from "@packages/kit/values";

/** A finding of the `--json` contract. */
export type Finding = ReturnType<typeof FindingSchema.parse>;

/** Every finding under a `findings` array of a `--json` result, at any depth (statements, scenarios, sections). */
export function findingsIn(value: unknown): Finding[] {
	const findings: Finding[] = [];
	const visit = (node: unknown, key?: string): void => {
		if (Array.isArray(node)) {
			for (const item of node) {
				const finding = key === "findings" ? FindingSchema.safeParse(item) : undefined;

				if (finding?.success) findings.push(finding.data);
				else visit(item);
			}

			return;
		}

		if (isObject(node)) for (const [child, inner] of Object.entries(node)) visit(inner, child);
	};

	visit(value);

	return findings;
}
