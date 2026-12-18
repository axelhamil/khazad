import type * as TS from "typescript";
import { type FileScope, unwrap, visibleDeclaration } from "./source-scope.ts";

const REQUEST_OBJECTS = new Set(["req", "request"]);
const REQUEST_PAYLOADS = new Set(["body", "query", "params"]);
const REQUEST_READERS = new Set(["json", "formData", "query", "queries", "param", "parseBody"]);
const PASSTHROUGH_CALLS = new Set(["Number", "parseInt", "parseFloat", "String", "BigInt"]);

export function isRequestSource(scope: FileScope, node: TS.Node, depth: number): boolean {
	const { ts } = scope;
	const inner = unwrap(ts, node);

	if (ts.isAwaitExpression(inner) || ts.isNonNullExpression(inner))
		return isRequestSource(scope, inner.expression, depth);

	if (ts.isPrefixUnaryExpression(inner) && inner.operator === ts.SyntaxKind.PlusToken)
		return isRequestSource(scope, inner.operand, depth);

	if (ts.isCallExpression(inner)) return isRequestCall(scope, inner, depth);

	if (ts.isPropertyAccessExpression(inner) || ts.isElementAccessExpression(inner))
		return isRequestPayload(ts, inner) || isRequestSource(scope, inner.expression, depth);

	if (isFallback(ts, inner))
		return isRequestSource(scope, inner.left, depth) || isRequestSource(scope, inner.right, depth);

	return ts.isIdentifier(inner) && isRequestVariable(scope, inner, depth);
}

function isRequestCall(scope: FileScope, call: TS.CallExpression, depth: number): boolean {
	const { ts } = scope;
	const callee = call.expression;
	const [first] = call.arguments;

	if (ts.isIdentifier(callee))
		return PASSTHROUGH_CALLS.has(callee.text) && !!first && isRequestSource(scope, first, depth);

	if (!ts.isPropertyAccessExpression(callee)) return false;

	const segments = chainSegments(ts, callee.expression);

	if (callee.name.text === "get") return segments.includes("searchParams");

	return REQUEST_READERS.has(callee.name.text) && segments.some((segment) => REQUEST_OBJECTS.has(segment));
}

function isRequestPayload(ts: typeof TS, node: TS.Expression): boolean {
	const segments = chainSegments(ts, node);
	const objectAt = segments.findIndex((segment) => REQUEST_OBJECTS.has(segment));

	return objectAt !== -1 && segments.slice(objectAt + 1).some((segment) => REQUEST_PAYLOADS.has(segment));
}

function isRequestVariable(scope: FileScope, name: TS.Identifier, depth: number): boolean {
	const declaration = visibleDeclaration(scope, name, depth);
	const initializer = declaration ? declaredValue(scope.ts, declaration) : undefined;

	return initializer !== undefined && isRequestSource(scope, initializer, depth + 1);
}

function declaredValue(ts: typeof TS, declaration: TS.Node): TS.Expression | undefined {
	let current: TS.Node = declaration;

	while (ts.isBindingElement(current) || ts.isObjectBindingPattern(current) || ts.isArrayBindingPattern(current))
		current = current.parent;

	return ts.isVariableDeclaration(current) ? current.initializer : undefined;
}

function chainSegments(ts: typeof TS, node: TS.Expression): string[] {
	const inner = unwrap(ts, node);

	if (ts.isIdentifier(inner)) return [inner.text];

	if (ts.isPropertyAccessExpression(inner)) return [...chainSegments(ts, inner.expression), inner.name.text];

	if (ts.isElementAccessExpression(inner) && ts.isStringLiteral(inner.argumentExpression))
		return [...chainSegments(ts, inner.expression), inner.argumentExpression.text];

	return [];
}

function isFallback(ts: typeof TS, node: TS.Node): node is TS.BinaryExpression {
	if (!ts.isBinaryExpression(node)) return false;

	const operator = node.operatorToken.kind;

	return operator === ts.SyntaxKind.QuestionQuestionToken || operator === ts.SyntaxKind.BarBarToken;
}
