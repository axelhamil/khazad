import type * as TS from "@typescript/typescript6";
import { type CodeHit, excerptOf } from "../domain/code-findings.ts";

export type TypeScriptApi = typeof TS;

interface LocalImport {
	local: string;
	module: string;
	name: string;
}

export interface FileScope {
	ts: TypeScriptApi;
	source: TS.SourceFile;
	imports: Map<string, LocalImport>;
	declarations: Map<string, TS.Node[]>;
	reported: Set<TS.Node>;
	hits: CodeHit[];
}

const DRIZZLE_MODULE = /^drizzle-orm(?:\/|$)/;
const NAMESPACE = "*";
const MAX_RESOLVE_DEPTH = 5;

export function parseSource(ts: TypeScriptApi, fileName: string, text: string): TS.SourceFile {
	return ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, scriptKind(ts, fileName));
}

export function fileScope(ts: TypeScriptApi, fileName: string, text: string): FileScope {
	const source = parseSource(ts, fileName, text);

	return {
		ts,
		source,
		imports: new Map(importedNames(ts, source).map((imported) => [imported.local, imported])),
		declarations: declarationsByName(ts, source),
		reported: new Set(),
		hits: [],
	};
}

export function report(scope: FileScope, rule: CodeHit["rule"], node: TS.Node, argument: TS.Node): void {
	const start = node.getStart(scope.source);
	const line = scope.source.getLineAndCharacterOfPosition(start).line + 1;

	scope.reported.add(argument);
	scope.hits.push({ rule, line, excerpt: excerptOf(node.getText(scope.source)) });
}

export function drizzleImportOf(scope: FileScope, node: TS.Node): string | undefined {
	if (!scope.ts.isIdentifier(node)) return undefined;

	const imported = scope.imports.get(node.text);

	return imported && DRIZZLE_MODULE.test(imported.module) ? imported.name : undefined;
}

export function isImportedNamespace(scope: FileScope, name: string): boolean {
	return scope.imports.get(name)?.name === NAMESPACE;
}

function constInitializer(scope: FileScope, node: TS.Node, depth: number): TS.Expression | undefined {
	if (!scope.ts.isIdentifier(node) || depth >= MAX_RESOLVE_DEPTH) return undefined;

	const [declaration, ...others] = scope.declarations.get(node.text) ?? [];

	if (!declaration || others.length > 0) return undefined;

	return isConstDeclaration(scope.ts, declaration) ? declaration.initializer : undefined;
}

export function visibleDeclaration(scope: FileScope, identifier: TS.Identifier, depth: number): TS.Node | undefined {
	const { ts } = scope;
	const declarations = scope.declarations.get(identifier.text) ?? [];

	if (depth >= MAX_RESOLVE_DEPTH) return undefined;

	for (let node: TS.Node | undefined = identifier; node; node = node.parent) {
		const visible = declarations.filter((declaration) => declarationContainer(ts, declaration) === node);

		if (visible.length > 0) return visible.length === 1 ? visible[0] : undefined;
	}

	return undefined;
}

export function visibleConstValue(scope: FileScope, node: TS.Node, depth: number): TS.Expression | undefined {
	if (!scope.ts.isIdentifier(node)) return undefined;

	const declaration = visibleDeclaration(scope, node, depth);

	return declaration && isConstDeclaration(scope.ts, declaration) ? declaration.initializer : undefined;
}

export function isStatic(scope: FileScope, node: TS.Node, depth: number): boolean {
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

export function isPlus(ts: TypeScriptApi, node: TS.Node): node is TS.BinaryExpression {
	return ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken;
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

export function methodName(ts: TypeScriptApi, call: TS.CallExpression): string | undefined {
	return ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : undefined;
}

export function chainAbove(
	ts: TypeScriptApi,
	anchor: TS.CallExpression,
): { top: TS.CallExpression; calls: TS.CallExpression[] } {
	const calls = [anchor];
	let top = anchor;

	for (let next = parentCall(ts, top); next; next = parentCall(ts, top)) {
		top = next;
		calls.push(next);
	}

	return { top, calls };
}

function parentCall(ts: TypeScriptApi, call: TS.CallExpression): TS.CallExpression | undefined {
	const access = call.parent;

	if (!ts.isPropertyAccessExpression(access) || access.expression !== call) return undefined;

	return ts.isCallExpression(access.parent) && access.parent.expression === access ? access.parent : undefined;
}

export function declaredValue(ts: TypeScriptApi, declaration: TS.Node): TS.Expression | undefined {
	let current = declaration;

	while (ts.isBindingElement(current) || ts.isObjectBindingPattern(current) || ts.isArrayBindingPattern(current))
		current = current.parent;

	return ts.isVariableDeclaration(current) ? current.initializer : undefined;
}

function declarationContainer(ts: TypeScriptApi, declaration: TS.Node): TS.Node | undefined {
	for (let node = declaration.parent; node; node = node.parent)
		if (ts.isBlock(node) || ts.isSourceFile(node) || ts.isFunctionLike(node) || ts.isIterationStatement(node, false))
			return node;

	return undefined;
}

function scriptKind(ts: TypeScriptApi, fileName: string): TS.ScriptKind {
	if (fileName.endsWith(".tsx")) return ts.ScriptKind.TSX;

	if (fileName.endsWith(".jsx")) return ts.ScriptKind.JSX;

	return /\.[cm]?js$/.test(fileName) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
}

export function importedNames(ts: TypeScriptApi, source: TS.SourceFile): LocalImport[] {
	return source.statements.flatMap((statement) => {
		if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) return [];

		const module = statement.moduleSpecifier.text;

		return clauseNames(ts, statement.importClause).map(({ local, name }) => ({ local, module, name }));
	});
}

function clauseNames(ts: TypeScriptApi, clause: TS.ImportClause | undefined): { local: string; name: string }[] {
	const bindings = clause?.namedBindings;
	const names = clause?.name ? [{ local: clause.name.text, name: "default" }] : [];

	if (!bindings) return names;

	if (ts.isNamespaceImport(bindings)) return [...names, { local: bindings.name.text, name: NAMESPACE }];

	return [
		...names,
		...bindings.elements.map(({ name, propertyName }) => ({ local: name.text, name: (propertyName ?? name).text })),
	];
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

function isStaticLookupTable(scope: FileScope, node: TS.Node, depth: number): boolean {
	const { ts } = scope;
	const initializer = constInitializer(scope, unwrap(ts, node), depth);
	const table = initializer ? unwrap(ts, initializer) : undefined;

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
