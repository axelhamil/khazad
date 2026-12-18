import { FindingSchema } from "@packages/contract/outputs";
import { isObject } from "@packages/kit/values";

/** A finding of the `--json` contract. */
export type Finding = ReturnType<typeof FindingSchema.parse>;

/** Every finding under a `findings` array of a `--json` result, at any depth (statements, scenarios, sections). */
export function findingsIn(value: unknown): Finding[] {
	if (Array.isArray(value)) return value.flatMap(findingsIn);

	if (!isObject(value)) return [];

	return Object.entries(value).flatMap(([key, child]) =>
		key === "findings" && Array.isArray(child) ? child.flatMap(findingsAt) : findingsIn(child),
	);
}

function findingsAt(item: unknown): Finding[] {
	const finding = FindingSchema.safeParse(item);

	return finding.success ? [finding.data] : findingsIn(item);
}
