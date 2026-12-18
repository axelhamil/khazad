import { type Token, tokenize, unquoteIdentifier } from "./sql-text.ts";
import { isObject, type JsonObject, optStr } from "./values.ts";

/** A table a plan reads, from the `Schema` and `Relation Name` fields of a VERBOSE plan node. */
export interface PlanRelation {
	schema: string;
	name: string;
}

/** A column of a plan relation, schema-qualified so two schemas with the same table never merge. */
export interface PlanColumn extends PlanRelation {
	column: string;
}

/**
 * A column met in a plan expression. `operator` is the comparison the column is a direct operand of
 * (`=`, `<`, `>=`, as written, on either side, through a `::` cast), undefined when the column sits
 * inside a function call, an arithmetic expression or a test such as `IS NULL`. `start` and `end` are
 * offsets in the expression text, end exclusive.
 */
export interface ColumnReference extends PlanColumn {
	operator: string | undefined;
	start: number;
	end: number;
}

const COMPARISON_CHARS = new Set(["=", "<", ">", "!", "~"]);
const TYPE_NAME_WORDS = new Set(["WITHOUT", "WITH", "TIME", "ZONE", "VARYING", "PRECISION"]);

/** The direct children of a plan node: its `Plans` array without anything that is not a node. */
export function planChildren(node: JsonObject): JsonObject[] {
	const plans = node.Plans;

	return Array.isArray(plans) ? plans.filter(isObject) : [];
}

/** Every node of a plan tree, depth first, the root first, following the `Plans` arrays. */
export function planNodes(root: JsonObject): JsonObject[] {
	return [root, ...planChildren(root).flatMap(planNodes)];
}

/**
 * Relations read by a VERBOSE JSON plan, keyed by the alias its expressions use (`Alias`, the relation
 * name when absent). Nodes without both `Relation Name` and `Schema` (CTE, subquery, function scans) are skipped.
 * `nodes` defaults to `planNodes(root)`; a caller that already walked the plan passes its list.
 */
export function planRelations(root: JsonObject, nodes = planNodes(root)): Map<string, PlanRelation> {
	const relations = new Map<string, PlanRelation>();

	for (const node of nodes) {
		const name = optStr(node, "Relation Name");
		const schema = optStr(node, "Schema");

		if (name && schema) relations.set(optStr(node, "Alias") ?? name, { schema, name });
	}

	return relations;
}

/**
 * `alias.column` references of a VERBOSE plan expression (a condition, a sort or group key), resolved
 * through the relations of the same plan, in text order. Tokens are read with the SQL tokenizer, so
 * literals never yield a column; an alias the plan does not know is skipped.
 */
export function columnReferences(expression: string, relations: Map<string, PlanRelation>): ColumnReference[] {
	const tokens = tokenize(expression);

	return tokens.flatMap((token, index) => {
		const dot = tokens[index + 1];
		const column = tokens[index + 2];
		const relation = relations.get(unquoteIdentifier(token.text));

		if (!relation || dot?.text !== "." || !column || (column.kind !== "word" && column.kind !== "identifier"))
			return [];

		return [
			{
				...relation,
				column: unquoteIdentifier(column.text),
				operator: operandOf(tokens, index, index + 3),
				start: token.start,
				end: column.end,
			},
		];
	});
}

function operandOf(tokens: Token[], first: number, next: number): string | undefined {
	const after = skipCast(tokens, next);
	const forward = comparisonAt(tokens, after, 1);

	if (forward) return forward;

	const following = tokens[after];

	if (following?.kind === "symbol" && following.text !== ")") return undefined;

	let before = first - 1;

	while (tokens[before]?.text === "(") before -= 1;

	return comparisonAt(tokens, before, -1);
}

function skipCast(tokens: Token[], start: number): number {
	let index = start;

	while (tokens[index]?.text === ")" && isCast(tokens, index + 1)) index += 1;

	while (isCast(tokens, index)) {
		index += 3;

		while (TYPE_NAME_WORDS.has(tokens[index]?.text.toUpperCase() ?? "")) index += 1;

		while (tokens[index]?.text === "[" && tokens[index + 1]?.text === "]") index += 2;
	}

	return index;
}

function isCast(tokens: Token[], index: number): boolean {
	return tokens[index]?.text === ":" && tokens[index + 1]?.text === ":";
}

function comparisonAt(tokens: Token[], start: number, step: 1 | -1): string | undefined {
	const chars: Token[] = [];
	let index = start;

	while (isComparisonChar(tokens[index]) && (chars.length === 0 || adjacent(chars, tokens[index], step))) {
		const current = tokens[index];

		if (current) chars.push(current);

		index += step;
	}

	const ordered = step === 1 ? chars : chars.reverse();

	return ordered.length > 0 ? ordered.map((item) => item.text).join("") : undefined;
}

function isComparisonChar(token: Token | undefined): boolean {
	return token?.kind === "symbol" && COMPARISON_CHARS.has(token.text);
}

function adjacent(chars: Token[], token: Token | undefined, step: 1 | -1): boolean {
	const last = chars[chars.length - 1];

	if (!last || !token) return false;

	return step === 1 ? last.end === token.start : token.end === last.start;
}
