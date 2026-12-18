import type { RuleId } from "@packages/contract/rule-ids";
import { type FootgunRuleId, footgunHint, isFootgunRule } from "./footgun-findings.ts";

export type CodeRuleId = Extract<
	RuleId,
	"sql_raw_dynamic" | "sql_identifier_dynamic" | "execute_dynamic_string" | "sql_string_concatenation"
>;

export const CODE_RULES: readonly CodeRuleId[] = [
	"sql_raw_dynamic",
	"sql_identifier_dynamic",
	"execute_dynamic_string",
	"sql_string_concatenation",
];

export interface CodeHit {
	rule: CodeRuleId | FootgunRuleId;
	line: number;
	excerpt: string;
}

const HINTS: Record<CodeRuleId, string> = {
	sql_raw_dynamic:
		"sql.raw() inserts its argument as SQL text unescaped: pass values through the sql`` template (parameters) and pick identifiers or keywords from a fixed list",
	sql_identifier_dynamic:
		"sql.identifier() from a variable lets the caller choose the table or column: map the input to an allowlist of names first",
	execute_dynamic_string:
		"execute() runs a plain string as SQL: build the query with the sql`` tag so interpolated values become parameters",
	sql_string_concatenation:
		"SQL text built by concatenation or an untagged template: use the sql`` tag or the query builder so values become parameters",
};

const SQL_SHAPES = [
	/\bselect\s+(?:distinct\s+)?(?:\*|[\w".()*]+(?:\s*,\s*[\w".()*]+)*)\s+from\s+["\w.]+/i,
	/\binsert\s+into\s+["\w.]+/i,
	/\bupdate\s+["\w.]+\s+set\s+["\w.]+\s*=/i,
	/\bdelete\s+from\s+["\w.]+/i,
	/\bwhere\s+["\w.]+\s*(?:=|<|>|!=|\bin\b|\blike\b|\bilike\b)/i,
	/\border\s+by\s+["\w.]+/i,
];

export function codeHint(rule: CodeHit["rule"]): string {
	return isFootgunRule(rule) ? footgunHint(rule) : HINTS[rule];
}

export function looksLikeSql(text: string): boolean {
	return SQL_SHAPES.some((shape) => shape.test(text));
}

export function excerptOf(code: string): string {
	const flat = code.replace(/\s+/g, " ").trim();

	return flat.length > 80 ? `${flat.slice(0, 77)}...` : flat;
}
