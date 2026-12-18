import type * as TS from "typescript";
import { isRequestSource } from "./request-source.ts";
import {
	drizzleImportOf,
	type FileScope,
	isImportedNamespace,
	isPlus,
	isStatic,
	report,
	type TypeScriptApi,
	unwrap,
	visibleConstValue,
	visibleDeclaration,
} from "./source-scope.ts";

const FILTERED_STATEMENTS = new Set(["select", "selectDistinct", "selectDistinctOn", "update", "delete"]);
const OPTIONAL_COMBINATORS = new Set(["and", "or"]);
const LIKE_OPERATORS = new Set(["like", "ilike", "notLike", "notIlike"]);
const PAGING_METHODS = new Set(["limit", "offset"]);
const DYNAMIC_QUERY = "$dynamic";
const ESCAPING_CALL = /escape/i;
const TABLE_FACTORY = /Table$|^table$/;

export function checkFootguns(scope: FileScope, call: TS.CallExpression): void {
	const method = methodName(scope.ts, call);
	const [argument] = call.arguments;

	if (!argument) return;

	if (method === "where") checkLostFilter(scope, call, argument);
	else if (method === "update" || method === "delete") checkUnboundedWrite(scope, call, method, argument);
	else if (method === "values" || method === "set") checkMassAssignment(scope, call, method, argument);
	else if (method && PAGING_METHODS.has(method)) checkPaging(scope, call, argument);
	else checkLike(scope, call);
}

function checkLostFilter(scope: FileScope, call: TS.CallExpression, filter: TS.Expression): void {
	if (!callsBelow(scope.ts, call).some((name) => FILTERED_STATEMENTS.has(name))) return;

	if (mayBeUndefined(scope, filter, 0) && !isGuarded(scope, call, filter))
		report(scope, "where_may_be_undefined", call, filter);
}

function checkUnboundedWrite(scope: FileScope, call: TS.CallExpression, method: string, table: TS.Expression): void {
	const above = callsAbove(scope.ts, call);

	if (call.arguments.length !== 1 || !isTable(scope, table) || above.includes("where") || above.includes(DYNAMIC_QUERY))
		return;

	if (method === "update" && !above.includes("set")) return;

	if (!isBuiltLater(scope.ts, chainTop(scope.ts, call))) report(scope, "write_without_where", call, table);
}

function checkMassAssignment(scope: FileScope, call: TS.CallExpression, method: string, row: TS.Expression): void {
	const statement = method === "values" ? "insert" : "update";

	if (call.arguments.length !== 1 || !callsBelow(scope.ts, call).includes(statement)) return;

	if (carriesRequest(scope, row)) report(scope, "mass_assignment", call, row);
}

function checkPaging(scope: FileScope, call: TS.CallExpression, count: TS.Expression): void {
	if (!callsBelow(scope.ts, call).some((name) => FILTERED_STATEMENTS.has(name) || name === "from")) return;

	if (isRequestSource(scope, count, 0)) report(scope, "limit_from_input", call, count);
}

function checkLike(scope: FileScope, call: TS.CallExpression): void {
	const operator = drizzleImportOf(scope, call.expression);
	const pattern = call.arguments[1];

	if (!operator || !LIKE_OPERATORS.has(operator) || !pattern) return;

	if (hasUnescapedInput(scope, pattern, 0)) report(scope, "like_unescaped_input", call, pattern);
}

function mayBeUndefined(scope: FileScope, node: TS.Node, depth: number): boolean {
	const { ts } = scope;
	const inner = unwrap(ts, node);

	if ((ts.isIdentifier(inner) && inner.text === "undefined") || ts.isVoidExpression(inner)) return true;

	if (ts.isConditionalExpression(inner))
		return mayBeUndefined(scope, inner.whenTrue, depth) || mayBeUndefined(scope, inner.whenFalse, depth);

	if (ts.isBinaryExpression(inner)) return mayBeUndefinedBinary(scope, inner, depth);

	if (ts.isCallExpression(inner)) return isOptionalCombination(scope, inner, depth);

	const initializer = visibleConstValue(scope, inner, depth);

	return initializer !== undefined && mayBeUndefined(scope, initializer, depth + 1);
}

function mayBeUndefinedBinary(scope: FileScope, node: TS.BinaryExpression, depth: number): boolean {
	const { ts } = scope;
	const operator = node.operatorToken.kind;

	if (operator === ts.SyntaxKind.AmpersandAmpersandToken) return true;

	if (operator === ts.SyntaxKind.QuestionQuestionToken || operator === ts.SyntaxKind.BarBarToken)
		return mayBeUndefined(scope, node.right, depth);

	return false;
}

function isOptionalCombination(scope: FileScope, call: TS.CallExpression, depth: number): boolean {
	const combinator = drizzleImportOf(scope, call.expression);

	if (!combinator || !OPTIONAL_COMBINATORS.has(combinator)) return false;

	return call.arguments.every(
		(argument) => scope.ts.isSpreadElement(argument) || mayBeUndefined(scope, argument, depth),
	);
}

function isGuarded(scope: FileScope, call: TS.CallExpression, filter: TS.Expression): boolean {
	const { ts } = scope;
	const name = unwrap(ts, filter);

	if (!ts.isIdentifier(name)) return false;

	for (let node: TS.Node = call; node.parent; node = node.parent) {
		const parent = node.parent;

		if (!ts.isBlock(parent) && !ts.isSourceFile(parent)) continue;

		const earlier = parent.statements.filter((statement) => statement.end <= node.pos);

		if (earlier.some((statement) => rejectsMissing(ts, statement, name.text))) return true;
	}

	return false;
}

function rejectsMissing(ts: TypeScriptApi, statement: TS.Statement, name: string): boolean {
	return (
		ts.isIfStatement(statement) && testsMissing(ts, statement.expression, name) && exits(ts, statement.thenStatement)
	);
}

function testsMissing(ts: TypeScriptApi, condition: TS.Expression, name: string): boolean {
	const inner = unwrap(ts, condition);

	if (ts.isPrefixUnaryExpression(inner) && inner.operator === ts.SyntaxKind.ExclamationToken)
		return isNamed(ts, inner.operand, name);

	if (!ts.isBinaryExpression(inner) || !isEquality(ts, inner.operatorToken.kind)) return false;

	return isNamed(ts, inner.left, name) && isMissingValue(ts, inner.right, inner.operatorToken.kind);
}

function isEquality(ts: TypeScriptApi, operator: TS.SyntaxKind): boolean {
	return operator === ts.SyntaxKind.EqualsEqualsEqualsToken || operator === ts.SyntaxKind.EqualsEqualsToken;
}

function isMissingValue(ts: TypeScriptApi, node: TS.Expression, operator: TS.SyntaxKind): boolean {
	if (ts.isIdentifier(node) && node.text === "undefined") return true;

	return operator === ts.SyntaxKind.EqualsEqualsToken && node.kind === ts.SyntaxKind.NullKeyword;
}

function isNamed(ts: TypeScriptApi, node: TS.Expression, name: string): boolean {
	const inner = unwrap(ts, node);

	return ts.isIdentifier(inner) && inner.text === name;
}

function exits(ts: TypeScriptApi, statement: TS.Statement): boolean {
	if (ts.isThrowStatement(statement) || ts.isReturnStatement(statement)) return true;

	const last = ts.isBlock(statement) ? statement.statements.at(-1) : undefined;

	return last !== undefined && exits(ts, last);
}

function isTable(scope: FileScope, node: TS.Expression): boolean {
	const { ts } = scope;
	const inner = unwrap(ts, node);

	if (ts.isPropertyAccessExpression(inner))
		return ts.isIdentifier(inner.expression) && isImportedNamespace(scope, inner.expression.text);

	if (!ts.isIdentifier(inner)) return false;

	if (scope.imports.has(inner.text)) return true;

	const declaration = visibleDeclaration(scope, inner, 0);
	const initializer = declaration && ts.isVariableDeclaration(declaration) ? declaration.initializer : undefined;

	return initializer !== undefined && ts.isCallExpression(initializer) && isTableFactory(ts, initializer.expression);
}

function isTableFactory(ts: TypeScriptApi, callee: TS.Expression): boolean {
	const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : ts.isIdentifier(callee) ? callee.text : "";

	return TABLE_FACTORY.test(name);
}

function carriesRequest(scope: FileScope, node: TS.Expression): boolean {
	const { ts } = scope;
	const inner = unwrap(ts, node);

	if (ts.isObjectLiteralExpression(inner))
		return inner.properties.some(
			(property) => ts.isSpreadAssignment(property) && isRequestSource(scope, property.expression, 0),
		);

	if (ts.isArrayLiteralExpression(inner)) return inner.elements.some((element) => carriesRequest(scope, element));

	if (ts.isSpreadElement(inner)) return isRequestSource(scope, inner.expression, 0);

	return isRequestSource(scope, inner, 0);
}

function hasUnescapedInput(scope: FileScope, node: TS.Node, depth: number): boolean {
	const { ts } = scope;
	const inner = unwrap(ts, node);

	if (isStatic(scope, inner, 0) || isEscaping(ts, inner)) return false;

	if (ts.isTemplateExpression(inner))
		return inner.templateSpans.some((span) => hasUnescapedInput(scope, span.expression, depth));

	if (isPlus(ts, inner))
		return hasUnescapedInput(scope, inner.left, depth) || hasUnescapedInput(scope, inner.right, depth);

	const initializer = visibleConstValue(scope, inner, depth);

	return initializer === undefined || hasUnescapedInput(scope, initializer, depth + 1);
}

function isEscaping(ts: TypeScriptApi, node: TS.Node): boolean {
	if (!ts.isCallExpression(node)) return false;

	const callee = node.expression;
	const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : ts.isIdentifier(callee) ? callee.text : "";

	return ESCAPING_CALL.test(name);
}

function methodName(ts: TypeScriptApi, call: TS.CallExpression): string | undefined {
	return ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : undefined;
}

function callsBelow(ts: TypeScriptApi, call: TS.CallExpression): string[] {
	const names: string[] = [];

	for (let node: TS.Node = call.expression; ; ) {
		if (ts.isPropertyAccessExpression(node)) node = node.expression;
		else if (ts.isCallExpression(node)) {
			const name = methodName(ts, node);

			if (name) names.push(name);

			node = node.expression;
		} else return names;
	}
}

function callsAbove(ts: TypeScriptApi, call: TS.CallExpression): string[] {
	const names: string[] = [];

	for (let node: TS.Expression = call; ; ) {
		const access = node.parent;
		const next = access?.parent;

		if (
			!access ||
			!ts.isPropertyAccessExpression(access) ||
			!next ||
			!ts.isCallExpression(next) ||
			next.expression !== access
		)
			return names;

		names.push(access.name.text);
		node = next;
	}
}

function chainTop(ts: TypeScriptApi, call: TS.CallExpression): TS.Expression {
	let top: TS.Expression = call;

	while (top.parent && ts.isPropertyAccessExpression(top.parent) && ts.isCallExpression(top.parent.parent))
		top = top.parent.parent;

	return top;
}

function isBuiltLater(ts: TypeScriptApi, top: TS.Expression): boolean {
	const parent = top.parent;

	if (ts.isVariableDeclaration(parent)) return true;

	return ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken;
}
