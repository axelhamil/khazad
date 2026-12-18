import { isTenantColumn } from "@packages/kit/tenant-columns";
import type * as TS from "typescript";
import { excerptOf } from "../domain/code-findings.ts";
import {
	CONNECTIVES,
	IGNORE_MARKER,
	JOIN_METHODS,
	mentionsColumn,
	OPERATORS,
	OWNER_COLUMNS,
	snakeCase,
	type TenantHit,
	type TenantTable,
} from "../domain/tenant-findings.ts";
import {
	type FileScope,
	fileScope,
	parseSource,
	type TypeScriptApi,
	unwrap,
	visibleDeclaration,
} from "./source-scope.ts";

interface QueryScope {
	ts: TypeScriptApi;
	file: FileScope;
	source: TS.SourceFile;
	tables: Map<string, TenantTable>;
	keys: Set<string>;
	columns: string[];
	seen: Set<TS.Node>;
	hits: TenantHit[];
}

interface TableBuilders {
	tables: Set<string>;
	schemas: Map<string, string>;
}

type Verdict = "carried" | "missing" | "unknown";

const PG_CORE = "drizzle-orm/pg-core";
const DEFAULT_SCHEMA = "public";
const ANCHORS = new Set(["from", "update", "delete"]);
const RELATIONAL = new Set(["findMany", "findFirst"]);
const PREDICATE_METHODS = new Set(["where", ...JOIN_METHODS]);
const INNER_JOINS = new Set(["innerJoin", "innerJoinLateral"]);
const NEGATION = /\b(?:or|not)\b|<>|!=/i;

export function tenantTablesOf(
	ts: TypeScriptApi,
	fileName: string,
	text: string,
	tenantColumns: readonly string[],
): TenantTable[] {
	const source = parseSource(ts, fileName, text);
	const builders = tableBuilders(ts, source);
	const tables: TenantTable[] = [];
	const walk = (node: TS.Node): void => {
		if (ts.isVariableDeclaration(node)) {
			const table = tenantTableOf(ts, node, builders, tenantColumns);

			if (table) tables.push(table);
		}

		ts.forEachChild(node, walk);
	};

	walk(source);

	return tables;
}

export function scanTenantPredicates(
	ts: TypeScriptApi,
	fileName: string,
	text: string,
	tables: readonly TenantTable[],
): TenantHit[] {
	if (tables.length === 0) return [];

	const file = fileScope(ts, fileName, text);
	const scope: QueryScope = {
		ts,
		file,
		source: file.source,
		tables: new Map(tables.map((table) => [table.name, table])),
		keys: new Set(tables.flatMap((table) => table.keys)),
		columns: [...new Set(tables.flatMap((table) => table.columns))],
		seen: new Set(),
		hits: [],
	};

	visit(scope, file.source);

	return scope.hits.sort((a, b) => a.line - b.line);
}

function tableBuilders(ts: TypeScriptApi, source: TS.SourceFile): TableBuilders {
	const tables = new Set<string>();
	const schemaBuilders = new Set<string>();

	for (const statement of source.statements) {
		if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;

		const bindings = statement.importClause?.namedBindings;

		if (statement.moduleSpecifier.text !== PG_CORE || !bindings || !ts.isNamedImports(bindings)) continue;

		for (const element of bindings.elements) {
			const imported = (element.propertyName ?? element.name).text;

			if (imported === "pgTable") tables.add(element.name.text);

			if (imported === "pgSchema") schemaBuilders.add(element.name.text);
		}
	}

	return { tables, schemas: schemaVariables(ts, source, schemaBuilders) };
}

function schemaVariables(ts: TypeScriptApi, source: TS.SourceFile, builders: Set<string>): Map<string, string> {
	const schemas = new Map<string, string>();
	const walk = (node: TS.Node): void => {
		const call = ts.isVariableDeclaration(node) && node.initializer ? unwrap(ts, node.initializer) : undefined;

		if (call && ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && ts.isCallExpression(call)) {
			const name = firstString(ts, call);

			if (ts.isIdentifier(call.expression) && builders.has(call.expression.text) && name)
				schemas.set(node.name.text, name);
		}

		ts.forEachChild(node, walk);
	};

	walk(source);

	return schemas;
}

function tenantTableOf(
	ts: TypeScriptApi,
	declaration: TS.VariableDeclaration,
	builders: TableBuilders,
	tenantColumns: readonly string[],
): TenantTable | undefined {
	const call = declaration.initializer ? unwrap(ts, declaration.initializer) : undefined;

	if (!call || !ts.isCallExpression(call) || !ts.isIdentifier(declaration.name)) return undefined;

	const schema = tableSchema(ts, call.expression, builders);
	const sqlName = firstString(ts, call);
	const columns = call.arguments[1] ? columnsObject(ts, call.arguments[1]) : undefined;

	if (schema === undefined || !sqlName || !columns) return undefined;

	const columnsOf = (names: readonly string[]) =>
		columns.properties.flatMap((property) => matchedColumnOf(ts, property, { schema, table: sqlName }, names));
	const matches = columnsOf(tenantColumns);

	if (matches.length === 0) return undefined;

	return {
		name: declaration.name.text,
		sqlName,
		keys: matches.map((match) => match.key),
		columns: matches.map((match) => match.column),
		ownerKeys: columnsOf(OWNER_COLUMNS).map((match) => match.key),
	};
}

function tableSchema(ts: TypeScriptApi, callee: TS.Expression, builders: TableBuilders): string | undefined {
	if (ts.isIdentifier(callee) && builders.tables.has(callee.text)) return DEFAULT_SCHEMA;

	if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== "table" || !ts.isIdentifier(callee.expression))
		return undefined;

	return builders.schemas.get(callee.expression.text);
}

function columnsObject(ts: TypeScriptApi, node: TS.Node): TS.ObjectLiteralExpression | undefined {
	const inner = unwrap(ts, node);

	if (ts.isObjectLiteralExpression(inner)) return inner;

	if (ts.isArrowFunction(inner) && !ts.isBlock(inner.body)) return columnsObject(ts, inner.body);

	return undefined;
}

function matchedColumnOf(
	ts: TypeScriptApi,
	property: TS.ObjectLiteralElementLike,
	table: { schema: string; table: string },
	entries: readonly string[],
): { key: string; column: string }[] {
	if (!ts.isPropertyAssignment(property)) return [];

	const key = ts.isIdentifier(property.name) || ts.isStringLiteral(property.name) ? property.name.text : undefined;

	if (!key) return [];

	const named = builderName(ts, property.initializer);
	const candidates = named ? [named] : [key, snakeCase(key)];
	const column = candidates.find((candidate) => isTenantColumn(entries, { ...table, column: candidate }));

	return column ? [{ key, column }] : [];
}

function builderName(ts: TypeScriptApi, node: TS.Node): string | undefined {
	const inner = unwrap(ts, node);

	if (!ts.isCallExpression(inner)) return undefined;

	const callee = inner.expression;

	if (ts.isPropertyAccessExpression(callee) && ts.isCallExpression(unwrap(ts, callee.expression)))
		return builderName(ts, callee.expression);

	return firstString(ts, inner);
}

function firstString(ts: TypeScriptApi, call: TS.CallExpression): string | undefined {
	const [first] = call.arguments;

	return first && ts.isStringLiteralLike(first) ? first.text : undefined;
}

function visit(scope: QueryScope, node: TS.Node): void {
	if (scope.ts.isCallExpression(node)) checkCall(scope, node);

	scope.ts.forEachChild(node, (child) => visit(scope, child));
}

function checkCall(scope: QueryScope, call: TS.CallExpression): void {
	const { ts } = scope;
	const callee = call.expression;

	if (!ts.isPropertyAccessExpression(callee)) return;

	const method = callee.name.text;

	if (ANCHORS.has(method)) checkChain(scope, call);
	else if (RELATIONAL.has(method)) checkRelational(scope, call, callee);
}

function checkChain(scope: QueryScope, anchor: TS.CallExpression): void {
	const table = tableOf(scope, anchor.arguments[0]);

	if (!table) return;

	const { top, calls } = chainAbove(scope.ts, anchor);

	if (scope.seen.has(top)) return;

	scope.seen.add(top);

	if (chainVerdict(scope, top, calls, table) === "missing") report(scope, top, table);
}

function chainVerdict(scope: QueryScope, top: TS.Expression, calls: TS.CallExpression[], table: TenantTable): Verdict {
	const methods = calls.map((call) => methodOf(scope.ts, call));

	if (methods.includes("$dynamic") || methods.includes("as") || isSubquery(scope, top) || isExtendedLater(scope, top))
		return "unknown";

	const wheres = calls
		.filter((call) => methodOf(scope.ts, call) === "where")
		.flatMap((call) => call.arguments.slice(0, 1));

	if (wheres.some((where) => scopesRows(scope, where, table))) return "carried";

	const predicates = calls.flatMap((call) => predicateOf(scope.ts, call));

	return predicatesVerdict(scope, predicates);
}

function predicatesVerdict(scope: QueryScope, predicates: TS.Node[]): Verdict {
	if (predicates.some((predicate) => carriesTenant(scope, predicate))) return "carried";

	return predicates.some((predicate) => isOpaqueCondition(scope, predicate)) ? "unknown" : "missing";
}

function checkRelational(scope: QueryScope, call: TS.CallExpression, callee: TS.PropertyAccessExpression): void {
	const { ts } = scope;
	const target = callee.expression;

	if (!ts.isPropertyAccessExpression(target) || !ts.isPropertyAccessExpression(target.expression)) return;

	if (target.expression.name.text !== "query") return;

	const table = scope.tables.get(target.name.text);

	if (table && relationalVerdict(scope, call.arguments[0], table) === "missing") report(scope, call, table);
}

function relationalVerdict(scope: QueryScope, argument: TS.Expression | undefined, table: TenantTable): Verdict {
	const { ts } = scope;

	if (!argument) return "missing";

	const options = unwrap(ts, argument);

	if (!ts.isObjectLiteralExpression(options) || options.properties.some((item) => !ts.isPropertyAssignment(item)))
		return "unknown";

	const where = options.properties.find(
		(item): item is TS.PropertyAssignment =>
			ts.isPropertyAssignment(item) && ts.isIdentifier(item.name) && item.name.text === "where",
	);

	return where ? relationalWhereVerdict(scope, where.initializer, table) : "missing";
}

function relationalWhereVerdict(scope: QueryScope, where: TS.Expression, table: TenantTable): Verdict {
	const { ts } = scope;
	const inner = unwrap(ts, where);

	if (ts.isObjectLiteralExpression(inner)) return objectWhereVerdict(scope, inner);

	const predicate = ts.isArrowFunction(inner) && !ts.isBlock(inner.body) ? inner.body : inner;

	if (scopesRows(scope, predicate, table)) return "carried";

	return predicatesVerdict(scope, [predicate]);
}

function objectWhereVerdict(scope: QueryScope, where: TS.ObjectLiteralExpression): Verdict {
	if (hasSpread(scope.ts, where)) return "unknown";

	return objectScopesTenant(scope, where) ? "carried" : "missing";
}

function objectScopesTenant(scope: QueryScope, where: TS.ObjectLiteralExpression): boolean {
	const { ts } = scope;

	return where.properties.some((property) => {
		if (ts.isShorthandPropertyAssignment(property)) return scope.keys.has(property.name.text);

		if (!ts.isPropertyAssignment(property) || !ts.isIdentifier(property.name)) return false;

		const value = unwrap(ts, property.initializer);

		if (property.name.text === "AND" && ts.isArrayLiteralExpression(value))
			return value.elements.some(
				(element) => ts.isObjectLiteralExpression(element) && objectScopesTenant(scope, element),
			);

		return scope.keys.has(property.name.text) && isEqualValue(ts, value);
	});
}

function isEqualValue(ts: TypeScriptApi, value: TS.Node): boolean {
	if (isUndefined(ts, value)) return false;

	if (!ts.isObjectLiteralExpression(value)) return true;

	const [only] = value.properties;

	return value.properties.length === 1 && only !== undefined && only.name !== undefined && isNamed(ts, only.name, "eq");
}

function chainAbove(ts: TypeScriptApi, anchor: TS.CallExpression): { top: TS.Expression; calls: TS.CallExpression[] } {
	const calls = [anchor];
	let top: TS.CallExpression = anchor;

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

function predicateOf(ts: TypeScriptApi, call: TS.CallExpression): TS.Node[] {
	const method = methodOf(ts, call);

	if (method === "where") return call.arguments.slice(0, 1);

	return method && INNER_JOINS.has(method) ? call.arguments.slice(1, 2) : [];
}

function methodOf(ts: TypeScriptApi, call: TS.CallExpression): string | undefined {
	return ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : undefined;
}

function tableOf(scope: QueryScope, argument: TS.Expression | undefined): TenantTable | undefined {
	const { ts } = scope;
	const inner = argument ? unwrap(ts, argument) : undefined;

	if (inner && ts.isIdentifier(inner)) return scope.tables.get(inner.text);

	return inner && ts.isPropertyAccessExpression(inner) ? scope.tables.get(inner.name.text) : undefined;
}

function carriesTenant(scope: QueryScope, predicate: TS.Node): boolean {
	return conjunctsOf(scope.ts, predicate).some((conjunct) => namesTenant(scope, conjunct));
}

function conjunctsOf(ts: TypeScriptApi, node: TS.Node): TS.Node[] {
	const inner = unwrap(ts, node);

	if (ts.isCallExpression(inner) && isNamed(ts, inner.expression, "and"))
		return inner.arguments.flatMap((argument) => conjunctsOf(ts, argument));

	return [inner];
}

function namesTenant(scope: QueryScope, conjunct: TS.Node): boolean {
	const { ts } = scope;

	if (ts.isTaggedTemplateExpression(conjunct)) return templateNamesTenant(scope, conjunct.template);

	const equality = equalityOf(ts, conjunct, ["eq", "inArray"]);

	return equality !== undefined && scopesColumn(scope, equality, (column) => isTenantColumnRef(scope, column));
}

function templateNamesTenant(scope: QueryScope, template: TS.TemplateLiteral): boolean {
	const { ts } = scope;
	const spans = ts.isTemplateExpression(template) ? template.templateSpans : [];
	const text = [
		ts.isTemplateExpression(template) ? template.head.text : template.text,
		...spans.map((span) => span.literal.text),
	].join(" ");

	if (NEGATION.test(text)) return false;

	return (
		mentionsColumn(text, scope.columns) || spans.some((span) => isTenantColumnRef(scope, unwrap(ts, span.expression)))
	);
}

function equalityOf(ts: TypeScriptApi, node: TS.Node, operators: string[]): [TS.Node, TS.Node] | undefined {
	if (!ts.isCallExpression(node) || !operators.some((operator) => isNamed(ts, node.expression, operator)))
		return undefined;

	const [left, right] = node.arguments;

	return left && right ? [unwrap(ts, left), unwrap(ts, right)] : undefined;
}

function scopesColumn(
	scope: QueryScope,
	[left, right]: [TS.Node, TS.Node],
	isColumn: (node: TS.Node) => boolean,
): boolean {
	return (isColumn(left) && !isTableColumn(scope, right)) || (isColumn(right) && !isTableColumn(scope, left));
}

function isTenantColumnRef(scope: QueryScope, node: TS.Node): boolean {
	return scope.ts.isPropertyAccessExpression(node) && scope.keys.has(node.name.text);
}

function isTableColumn(scope: QueryScope, node: TS.Node): boolean {
	const { ts } = scope;

	return (
		ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && scope.tables.has(node.expression.text)
	);
}

function scopesRows(scope: QueryScope, where: TS.Node, table: TenantTable): boolean {
	return conjunctsOf(scope.ts, where).some((conjunct) => {
		const equality = equalityOf(scope.ts, conjunct, ["eq"]);

		if (!equality) return false;

		const [left, right] = equality;

		return (
			scopesColumn(scope, equality, (column) => isOwnerColumn(scope, column, table)) ||
			isRowOfTable(scope, left, right, table) ||
			isRowOfTable(scope, right, left, table)
		);
	});
}

function isNamed(ts: TypeScriptApi, node: TS.Node, name: string): boolean {
	return ts.isIdentifier(node) && node.text === name;
}

function isOwnerColumn(scope: QueryScope, node: TS.Node, table: TenantTable): boolean {
	const { ts } = scope;

	if (!ts.isPropertyAccessExpression(node) || !isNamed(ts, node.expression, table.name)) return false;

	return table.ownerKeys.includes(node.name.text);
}

function isRowOfTable(scope: QueryScope, column: TS.Node, value: TS.Node, table: TenantTable): boolean {
	const { ts } = scope;

	if (!ts.isPropertyAccessExpression(column) || !isNamed(ts, column.expression, table.name)) return false;

	const row = rowIdentifier(ts, value);
	const declaration = row ? visibleDeclaration(scope.file, row, 0) : undefined;
	const initializer = declaration ? declaredInitializer(ts, declaration) : undefined;

	return initializer !== undefined && readsTable(scope, initializer, table);
}

function rowIdentifier(ts: TypeScriptApi, value: TS.Node): TS.Identifier | undefined {
	if (!ts.isPropertyAccessExpression(value) && !ts.isElementAccessExpression(value)) return undefined;

	const target = unwrap(ts, value.expression);

	return ts.isIdentifier(target) ? target : rowIdentifier(ts, target);
}

function declaredInitializer(ts: TypeScriptApi, declaration: TS.Node): TS.Expression | undefined {
	let current: TS.Node = declaration;

	while (ts.isBindingElement(current) || ts.isArrayBindingPattern(current) || ts.isObjectBindingPattern(current))
		current = current.parent;

	return ts.isVariableDeclaration(current) ? current.initializer : undefined;
}

function readsTable(scope: QueryScope, node: TS.Node, table: TenantTable): boolean {
	const { ts } = scope;

	if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
		const method = node.expression.name.text;
		const target = node.expression.expression;

		if (method === "from" && tableOf(scope, node.arguments[0]) === table) return true;

		if (RELATIONAL.has(method) && ts.isPropertyAccessExpression(target) && target.name.text === table.name) return true;
	}

	return ts.forEachChild(node, (child) => readsTable(scope, child, table) || undefined) ?? false;
}

function isOpaqueCondition(scope: QueryScope, node: TS.Node): boolean {
	const { ts } = scope;
	const inner = unwrap(ts, node);

	if (ts.isTaggedTemplateExpression(inner) || inner.kind === ts.SyntaxKind.UndefinedKeyword) return false;

	if (ts.isConditionalExpression(inner))
		return isOpaqueCondition(scope, inner.whenTrue) || isOpaqueCondition(scope, inner.whenFalse);

	if (!ts.isCallExpression(inner) || !ts.isIdentifier(inner.expression)) return !isUndefined(ts, inner);

	const name = inner.expression.text;

	if (CONNECTIVES.has(name))
		return inner.arguments.some((argument) => ts.isSpreadElement(argument) || isOpaqueCondition(scope, argument));

	return !OPERATORS.has(name);
}

function isUndefined(ts: TypeScriptApi, node: TS.Node): boolean {
	return ts.isIdentifier(node) && node.text === "undefined";
}

function hasSpread(ts: TypeScriptApi, node: TS.Node): boolean {
	if (ts.isSpreadAssignment(node) || ts.isSpreadElement(node)) return true;

	return ts.forEachChild(node, (child) => hasSpread(ts, child) || undefined) ?? false;
}

function isSubquery(scope: QueryScope, top: TS.Expression): boolean {
	const { ts } = scope;
	let parent = top.parent;

	while (ts.isParenthesizedExpression(parent)) parent = parent.parent;

	return ts.isCallExpression(parent) && ts.isIdentifier(parent.expression) && OPERATORS.has(parent.expression.text);
}

function isExtendedLater(scope: QueryScope, top: TS.Expression): boolean {
	const { ts } = scope;
	const declaration = top.parent;

	if (!ts.isVariableDeclaration(declaration) || !ts.isIdentifier(declaration.name)) return false;

	const name = declaration.name.text;
	const extendsQuery = (node: TS.Node): boolean => {
		if (
			ts.isPropertyAccessExpression(node) &&
			ts.isIdentifier(node.expression) &&
			node.expression.text === name &&
			(PREDICATE_METHODS.has(node.name.text) || node.name.text === "$dynamic")
		)
			return true;

		return ts.forEachChild(node, (child) => extendsQuery(child) || undefined) ?? false;
	};

	return extendsQuery(scope.source);
}

function report(scope: QueryScope, node: TS.Node, table: TenantTable): void {
	const { source } = scope;
	const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;

	if (isIgnored(scope, node, line)) return;

	scope.hits.push({ line, excerpt: excerptOf(node.getText(source)), table });
}

function isIgnored(scope: QueryScope, node: TS.Node, line: number): boolean {
	const { ts, source } = scope;
	const text = source.getFullText();
	const statement = enclosingStatement(ts, node);
	const comments = ts.getLeadingCommentRanges(text, statement.getFullStart()) ?? [];
	const lineText = text.split("\n")[line - 1] ?? "";

	return IGNORE_MARKER.test(lineText) || comments.some((range) => IGNORE_MARKER.test(text.slice(range.pos, range.end)));
}

function enclosingStatement(ts: TypeScriptApi, node: TS.Node): TS.Node {
	let current = node;

	while (current.parent && !ts.isBlock(current.parent) && !ts.isSourceFile(current.parent)) current = current.parent;

	return current;
}
