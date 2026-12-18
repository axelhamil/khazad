/** A finding no plan node carries (a catalog fact, a migration, a line of code, a call count): no path, no cost. */
export interface PlanlessFinding<TRule extends string> {
	rule: TRule;
	node: string;
	path: "";
	costMs: 0;
	buffers: 0;
	numbers: Record<string, number>;
	hint: string;
}

/** Builds a `PlanlessFinding`. Contract: the key order is the one `--json` prints. */
export function planlessFinding<TRule extends string>(
	rule: TRule,
	node: string,
	hint: string,
	numbers: Record<string, number> = {},
): PlanlessFinding<TRule> {
	return { rule, node, path: "", costMs: 0, buffers: 0, numbers, hint };
}
