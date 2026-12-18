import { DRIZZLE_FOOTGUN_RULE_IDS, type RuleId } from "@packages/contract/rule-ids";

export type FootgunRuleId = Extract<RuleId, (typeof DRIZZLE_FOOTGUN_RULE_IDS)[number]>;

export const FOOTGUN_RULES: readonly FootgunRuleId[] = DRIZZLE_FOOTGUN_RULE_IDS;

const HINTS: Record<FootgunRuleId, string> = {
	where_may_be_undefined:
		"and() and or() of conditions that are all undefined return undefined and .where(undefined) drops the filter: the statement reads or writes every row; reject an empty filter set before the query or keep one condition always present",
	write_without_where:
		"update or delete with no .where() touches every row of the table: add the where, or write .where(sql`true`) when the whole table is really meant",
	mass_assignment:
		"values() or set() receives the request body as is: the caller can write any column (role, owner, price); parse it with a schema that lists the writable columns (drizzle-zod createInsertSchema().pick, Zod, valibot) first",
	like_unescaped_input:
		"like/ilike pattern built from input keeps its % and _ wildcards: the caller can match everything or force a full scan; escape \\, % and _ in the input before adding your own wildcards",
	limit_from_input:
		"limit() or offset() taken from the request with no cap: one call can ask for every row or a huge offset; clamp it (Math.min) or parse it with a schema max",
};

export function isFootgunRule(rule: string): rule is FootgunRuleId {
	return FOOTGUN_RULES.some((id) => id === rule);
}

export function footgunHint(rule: FootgunRuleId): string {
	return HINTS[rule];
}
