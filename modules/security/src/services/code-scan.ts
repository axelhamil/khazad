import type * as TS from "typescript";
import { type CodeHit, looksLikeSql } from "../domain/code-findings.ts";
import { checkFootguns } from "./footgun-scan.ts";
import {
	drizzleImportOf,
	type FileScope,
	fileScope,
	isPlus,
	isStatic,
	report,
	type TypeScriptApi,
	unwrap,
} from "./source-scope.ts";

export type { TypeScriptApi } from "./source-scope.ts";

const DYNAMIC_PART = "x";

export function isTypeScriptApi(value: unknown): value is TypeScriptApi {
	if (typeof value !== "object" || value === null) return false;

	return ["createSourceFile", "forEachChild", "isCallExpression"].every(
		(key) => typeof Reflect.get(value, key) === "function",
	);
}

export function scanSource(ts: TypeScriptApi, fileName: string, text: string): CodeHit[] {
	const scope = fileScope(ts, fileName, text);

	visit(scope, scope.source);

	return scope.hits.sort((a, b) => a.line - b.line);
}

function visit(scope: FileScope, node: TS.Node): void {
	const { ts } = scope;

	if (ts.isCallExpression(node)) {
		checkCall(scope, node);
		checkFootguns(scope, node);
	} else if (isConcatenationRoot(ts, node)) checkConcatenation(scope, node);

	ts.forEachChild(node, (child) => visit(scope, child));
}

function checkCall(scope: FileScope, call: TS.CallExpression): void {
	const { ts } = scope;
	const callee = call.expression;
	const argument = call.arguments[0];

	if (!argument || !ts.isPropertyAccessExpression(callee)) return;

	const method = callee.name.text;
	const onSqlTag = drizzleImportOf(scope, callee.expression) === "sql";

	if (onSqlTag && method === "raw" && !isStatic(scope, argument, 0)) report(scope, "sql_raw_dynamic", call, argument);

	if (onSqlTag && method === "identifier" && !isStatic(scope, argument, 0))
		report(scope, "sql_identifier_dynamic", call, argument);

	if (method === "execute" && isBuiltString(ts, argument) && !isStatic(scope, argument, 0))
		report(scope, "execute_dynamic_string", call, argument);
}

function checkConcatenation(scope: FileScope, node: TS.Expression): void {
	if (isInsideReportedOrTagged(scope, node) || isStatic(scope, node, 0)) return;

	if (looksLikeSql(literalText(scope.ts, node))) report(scope, "sql_string_concatenation", node, node);
}

function isBuiltString(ts: TypeScriptApi, node: TS.Expression): boolean {
	const inner = unwrap(ts, node);

	return ts.isTemplateExpression(inner) || isPlus(ts, inner);
}

function isConcatenationRoot(ts: TypeScriptApi, node: TS.Node): node is TS.Expression {
	if (ts.isTemplateExpression(node)) return !ts.isTaggedTemplateExpression(node.parent);

	if (!isPlus(ts, node)) return false;

	let parent = node.parent;

	while (ts.isParenthesizedExpression(parent)) parent = parent.parent;

	return !isPlus(ts, parent);
}

function isInsideReportedOrTagged(scope: FileScope, node: TS.Node): boolean {
	for (let current: TS.Node | undefined = node; current; current = current.parent) {
		if (scope.reported.has(current) || scope.ts.isTaggedTemplateExpression(current)) return true;
	}

	return false;
}

function literalText(ts: TypeScriptApi, node: TS.Node): string {
	const inner = unwrap(ts, node);

	if (ts.isStringLiteral(inner) || ts.isNoSubstitutionTemplateLiteral(inner)) return inner.text;

	if (isPlus(ts, inner)) return `${literalText(ts, inner.left)}${literalText(ts, inner.right)}`;

	if (ts.isTemplateExpression(inner))
		return inner.templateSpans.reduce((text, span) => `${text}${DYNAMIC_PART}${span.literal.text}`, inner.head.text);

	return DYNAMIC_PART;
}
