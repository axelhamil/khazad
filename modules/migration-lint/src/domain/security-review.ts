import { EXTERNAL_ACCESS_EXTENSIONS, type SecurityRuleId } from "@packages/contract/rule-ids";
import { type Token, tokenize } from "@packages/kit/sql-text";
import { indexAtDepthZero, readName, skipWords, textOf, word } from "./sql-cursor.ts";
import type { Statement } from "./statement.ts";

export interface SecurityFlag {
	rule: SecurityRuleId;
	node: string;
	hint: string;
	line: number;
}

interface Flagged {
	rule: SecurityRuleId;
	node: string;
}

interface ParsedStatement {
	statement: Statement;
	tokens: Token[];
}

type Detector = (parsed: ParsedStatement) => Flagged[];

const ADVICE: Partial<Record<SecurityRuleId, string>> = {
	rls_disabled: "its policies stop applying, every role that can read it sees every row: keep RLS enabled",
	policy_dropped: "the rows it guarded follow the remaining policies, or none at all: create the replacement",
	public_table_grant: "every role, present and future, gets these privileges: grant them to the app role instead",
	schema_create_to_public: "any role can create objects that shadow yours: grant CREATE to the owner role only",
	public_default_privileges: "every table created later is granted to every role: name the app role instead",
	security_definer_search_path:
		"it runs with its owner's rights and resolves names with the caller's path: add SET search_path = pg_catalog, pg_temp",
	external_access_extension:
		"the database can reach the network or the server's files: drop it unless the app needs it",
	app_role_superuser: "superuser skips every privilege and RLS policy: keep roles NOSUPERUSER",
	app_role_bypass_rls: "BYPASSRLS makes every policy moot for the role: keep roles NOBYPASSRLS",
};

const ROLE_ATTRIBUTES: Partial<Record<string, SecurityRuleId>> = {
	SUPERUSER: "app_role_superuser",
	BYPASSRLS: "app_role_bypass_rls",
};

const NON_TABLE_OBJECTS = new Set([
	"FUNCTION",
	"FUNCTIONS",
	"PROCEDURE",
	"PROCEDURES",
	"ROUTINE",
	"ROUTINES",
	"DATABASE",
	"DOMAIN",
	"FOREIGN",
	"LANGUAGE",
	"LARGE",
	"PARAMETER",
	"TABLESPACE",
	"TYPE",
	"TYPES",
	"SCHEMAS",
]);

const ROLE_SUBCOMMANDS = new Set(["SET", "RESET", "RENAME", "IN"]);

const DETECTORS: Detector[] = [
	rowSecurity,
	droppedPolicy,
	publicGrant,
	publicDefaultPrivileges,
	definerWithoutPath,
	externalExtension,
	roleAttributes,
];

export function reviewSecurity(statements: readonly Statement[]): SecurityFlag[] {
	const parsed = statements.map((statement) => ({ statement, tokens: tokenize(statement.sql) }));
	const recreated = new Set(parsed.flatMap(createdPolicy));

	return parsed.flatMap((item) =>
		DETECTORS.flatMap((detect) => detect(item))
			.filter(({ rule, node }) => rule !== "policy_dropped" || !recreated.has(node))
			.map(({ rule, node }) => ({ rule, node, hint: `${node}: ${ADVICE[rule] ?? ""}`, line: item.statement.line })),
	);
}

function rowSecurity({ statement }: ParsedStatement): Flagged[] {
	const disabled = statement.actions.some((action) => action.type === "disable_row_security");

	return disabled && statement.table ? [{ rule: "rls_disabled", node: statement.table.name }] : [];
}

function droppedPolicy({ statement, tokens }: ParsedStatement): Flagged[] {
	if (word(tokens, 0) !== "DROP" || word(tokens, 1) !== "POLICY") return [];

	const policy = policyOn(statement.sql, tokens, skipWords(tokens, 2, ["IF", "EXISTS"]));

	return policy ? [{ rule: "policy_dropped", node: policy }] : [];
}

function createdPolicy({ statement, tokens }: ParsedStatement): string[] {
	if (word(tokens, 0) !== "CREATE" || word(tokens, 1) !== "POLICY") return [];

	const policy = policyOn(statement.sql, tokens, 2);

	return policy ? [policy] : [];
}

function policyOn(sql: string, tokens: Token[], at: number): string | undefined {
	const policy = readName(sql, tokens, at);

	if (!policy || word(tokens, policy.next) !== "ON") return undefined;

	const table = readName(sql, tokens, policy.next + 1);

	return table ? `${policy.name} on ${table.name}` : undefined;
}

function publicGrant({ statement, tokens }: ParsedStatement): Flagged[] {
	if (word(tokens, 0) !== "GRANT") return [];

	const onAt = keywordAt(tokens, 1, "ON");

	if (onAt === -1 || !grantsToPublic(tokens, onAt)) return [];

	const object = word(tokens, onAt + 1) ?? "";
	const node = textOf(statement.sql, tokens.slice(onAt + 1, keywordAt(tokens, onAt, "TO")));

	if (object === "SCHEMA")
		return grantsCreate(tokens.slice(1, onAt)) ? [{ rule: "schema_create_to_public", node }] : [];

	const objects = object === "ALL" ? (word(tokens, onAt + 2) ?? "") : object;

	if (NON_TABLE_OBJECTS.has(objects)) return [];

	return [{ rule: "public_table_grant", node }];
}

function publicDefaultPrivileges({ statement, tokens }: ParsedStatement): Flagged[] {
	if (skipWords(tokens, 0, ["ALTER", "DEFAULT", "PRIVILEGES"]) !== 3) return [];

	const grantAt = keywordAt(tokens, 3, "GRANT");

	if (grantAt === -1 || !grantsToPublic(tokens, grantAt)) return [];

	const objects = word(tokens, keywordAt(tokens, grantAt, "ON") + 1);

	if (objects !== "TABLES" && objects !== "SEQUENCES") return [];

	const scope = textOf(statement.sql, tokens.slice(3, grantAt));

	return [{ rule: "public_default_privileges", node: scope ? `default privileges ${scope}` : "default privileges" }];
}

function grantsToPublic(tokens: Token[], from: number): boolean {
	const toAt = keywordAt(tokens, from, "TO");

	if (toAt === -1) return false;

	const endAt = indexAtDepthZero(tokens, toAt, (token) => isWord(token, "WITH") || isWord(token, "GRANTED"));
	const grantees = tokens.slice(toAt + 1, endAt === -1 ? undefined : endAt);

	return grantees.some((token) => isWord(token, "PUBLIC"));
}

function grantsCreate(privileges: Token[]): boolean {
	return privileges.some((token) => isWord(token, "CREATE") || isWord(token, "ALL"));
}

function definerWithoutPath({ statement, tokens }: ParsedStatement): Flagged[] {
	const kindAt = skipWords(tokens, 1, ["OR", "REPLACE"]);
	const kind = word(tokens, kindAt);

	if (word(tokens, 0) !== "CREATE" || (kind !== "FUNCTION" && kind !== "PROCEDURE")) return [];

	const name = readName(statement.sql, tokens, kindAt + 1);
	const definer = followedBy(tokens, "SECURITY", "DEFINER");
	const pinned = followedBy(tokens, "SET", "SEARCH_PATH");

	return name && definer && !pinned ? [{ rule: "security_definer_search_path", node: name.name }] : [];
}

function externalExtension({ statement, tokens }: ParsedStatement): Flagged[] {
	if (word(tokens, 0) !== "CREATE" || word(tokens, 1) !== "EXTENSION") return [];

	const name = readName(statement.sql, tokens, skipWords(tokens, 2, ["IF", "NOT", "EXISTS"]));

	return name && EXTERNAL_ACCESS_EXTENSIONS.includes(name.name)
		? [{ rule: "external_access_extension", node: name.name }]
		: [];
}

function roleAttributes({ statement, tokens }: ParsedStatement): Flagged[] {
	const verb = word(tokens, 0);
	const object = word(tokens, 1);

	if ((verb !== "ALTER" && verb !== "CREATE") || (object !== "ROLE" && object !== "USER")) return [];

	const role = readName(statement.sql, tokens, 2);

	if (!role || ROLE_SUBCOMMANDS.has(word(tokens, skipWords(tokens, role.next, ["WITH"])) ?? "")) return [];

	return tokens.slice(role.next).flatMap((_, offset) => {
		const rule = ROLE_ATTRIBUTES[word(tokens, role.next + offset) ?? ""];

		return rule ? [{ rule, node: role.name }] : [];
	});
}

function keywordAt(tokens: Token[], from: number, keyword: string): number {
	return indexAtDepthZero(tokens, from, (token) => isWord(token, keyword));
}

function followedBy(tokens: Token[], first: string, second: string): boolean {
	return tokens.some((token, index) => isWord(token, first) && word(tokens, index + 1) === second);
}

function isWord(token: Token, expected: string): boolean {
	return token.kind === "word" && token.text.toUpperCase() === expected;
}
