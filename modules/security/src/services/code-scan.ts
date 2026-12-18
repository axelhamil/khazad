import type * as TS from "typescript";
import { type CodeHit, type CodeRuleId, excerptOf, looksLikeSql } from "../domain/code-findings.ts";

export type TypeScriptApi = typeof TS;

interface FileScope {
	ts: TypeScriptApi;
	source: TS.SourceFile;
	sqlTags: Set<string>;
	declarations: Map<string, TS.Node[]>;
	reported: Set<TS.Node>;
	hits: CodeHit[];
}

const DRIZZLE_MODULE = /^drizzle-orm(?:\/|$)/;
const MAX_RESOLVE_DEPTH = 5;
const DYNAMIC_PART = "x";

export function isTypeScriptApi(value: unknown): value is TypeScriptApi {
	if (typeof value !== "object" || value === null) return false;

	return ["createSourceFile", "forEachChild", "isCallExpression"].every(
		(key) => typeof Reflect.get(value, key) === "function",
	);
}

export function parseSource(ts: TypeScriptApi, fileName: string, text: string): TS.SourceFile {
	return ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, scriptKind(ts, fileName));
}

export function scanSource(ts: TypeScriptApi, fileName: string, text: string): CodeHit[] {
	const source = parseSource(ts, fileName, text);
	const scope: FileScope = {
		ts,
		source,
		sqlTags: drizzleSqlBindings(ts, source),
		declarations: declarationsByName(ts, source),
		reported: new Set(),
		hits: [],
	};

	visit(scope, source);

	return scope.hits.sort((a, b) => a.line - b.line);
}

function scriptKind(ts: TypeScriptApi, fileName: string): TS.ScriptKind {
	if (fileName.endsWith(".tsx")) return ts.ScriptKind.TSX;

	if (fileName.endsWith(".jsx")) return ts.ScriptKind.JSX;

	return /\.[cm]?js$/.test(fileName) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
}

function drizzleSqlBindings(ts: TypeScriptApi, source: TS.SourceFile): Set<string> {
	const names = new Set<string>();

	for (const statement of source.statements) {
		if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;

		if (!DRIZZLE_MODULE.test(statement.moduleSpecifier.text)) continue;

		const bindings = statement.importClause?.namedBindings;

		if (!bindings || !ts.isNamedImports(bindings)) continue;

		for (const element of bindings.elements)
			if ((element.propertyName ?? element.name).text === "sql") names.add(element.name.text);
	}

	return names;
}

function declarationsByName(ts: TypeScriptApi, source: TS.SourceFile): Map<string, TS.Node[]> {
	const declarations = new Map<string, TS.Node[]>();
	const record = (name: TS.Node, node: TS.Node): void => {
		if (!ts.isIdentifier(name)) return;

		declarations.set(name.text, [...(declarations.get(name.text) ?? []), node]);
	};
	const walk = (node: TS.Node): void => {
		if (ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isBindingElement(node)) record(node.name, node);

		ts.forEachChild(node, walk);
	};

	walk(source);

	return declarations;
}

function visit(scope: FileScope, node: TS.Node): void {
	const { ts } = scope;

	if (ts.isCallExpression(node)) checkCall(scope, node);
	else if (isConcatenationRoot(ts, node)) checkConcatenation(scope, node);

	ts.forEachChild(node, (child) => visit(scope, child));
}

function checkCall(scope: FileScope, call: TS.CallExpression): void {
	const { ts } = scope;
	const callee = call.expression;
	const argument = call.arguments[0];

	if (!argument || !ts.isPropertyAccessExpression(callee)) return;

	const method = callee.name.text;
	const onSqlTag = ts.isIdentifier(callee.expression) && scope.sqlTags.has(callee.expression.text);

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

function report(scope: FileScope, rule: CodeRuleId, node: TS.Node, argument: TS.Node): void {
	const start = node.getStart(scope.source);
	const line = scope.source.getLineAndCharacterOfPosition(start).line + 1;

	scope.reported.add(argument);
	scope.hits.push({ rule, line, excerpt: excerptOf(node.getText(scope.source)) });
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

function isPlus(ts: TypeScriptApi, node: TS.Node): node is TS.BinaryExpression {
	return ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken;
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

function isStatic(scope: FileScope, node: TS.Node, depth: number): boolean {
	const { ts } = scope;
	const inner = unwrap(ts, node);

	if (ts.isStringLiteral(inner) || ts.isNoSubstitutionTemplateLiteral(inner) || ts.isNumericLiteral(inner)) return true;

	if (ts.isTemplateExpression(inner))
		return inner.templateSpans.every((span) => isStatic(scope, span.expression, depth));

	if (isPlus(ts, inner)) return isStatic(scope, inner.left, depth) && isStatic(scope, inner.right, depth);

	if (ts.isConditionalExpression(inner))
		return isStatic(scope, inner.whenTrue, depth) && isStatic(scope, inner.whenFalse, depth);

	if (ts.isElementAccessExpression(inner) || ts.isPropertyAccessExpression(inner))
		return isStaticLookupTable(scope, inner.expression, depth);

	return ts.isIdentifier(inner) && isStaticConstant(scope, inner.text, depth);
}

function isStaticLookupTable(scope: FileScope, node: TS.Node, depth: number): boolean {
	const { ts } = scope;
	const inner = unwrap(ts, node);

	if (depth >= MAX_RESOLVE_DEPTH || !ts.isIdentifier(inner)) return false;

	const declarations = scope.declarations.get(inner.text) ?? [];
	const [declaration] = declarations;

	if (declarations.length !== 1 || !declaration || !isConstDeclaration(ts, declaration)) return false;

	const table = declaration.initializer ? unwrap(ts, declaration.initializer) : undefined;

	if (table && ts.isArrayLiteralExpression(table))
		return table.elements.every((element) => isStatic(scope, element, depth + 1));

	if (!table || !ts.isObjectLiteralExpression(table)) return false;

	return table.properties.every(
		(property) => ts.isPropertyAssignment(property) && isStatic(scope, property.initializer, depth + 1),
	);
}

function isStaticConstant(scope: FileScope, name: string, depth: number): boolean {
	const declarations = scope.declarations.get(name) ?? [];

	if (depth >= MAX_RESOLVE_DEPTH || declarations.length === 0) return false;

	return declarations.every((declaration) => isStaticConstDeclaration(scope, declaration, depth));
}

function isStaticConstDeclaration(scope: FileScope, declaration: TS.Node, depth: number): boolean {
	const { ts } = scope;

	if (!isConstDeclaration(ts, declaration) || !declaration.initializer) return false;

	return isStatic(scope, declaration.initializer, depth + 1);
}

function isConstDeclaration(ts: TypeScriptApi, node: TS.Node): node is TS.VariableDeclaration {
	if (!ts.isVariableDeclaration(node)) return false;

	return ts.isVariableDeclarationList(node.parent) && (node.parent.flags & ts.NodeFlags.Const) !== 0;
}

export function unwrap(ts: TypeScriptApi, node: TS.Node): TS.Node {
	if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node))
		return unwrap(ts, node.expression);

	return node;
}
