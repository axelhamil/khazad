import { UnsafeTargetError, UsageError } from "@packages/kit/errors";
import {
	maxParamIndex,
	type StatementEffect,
	splitStatements,
	statementEffect,
	statementText,
	type Token,
	tokenize,
	upperWords,
} from "@packages/kit/sql-text";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const DANGEROUS_NAME = /(^|[^a-z])(prod|production|staging|stg|preprod)([^a-z]|$)/i;
const CLOUD_MARKERS = [
	"amazonaws",
	"rds",
	"supabase",
	"neon",
	"render",
	"railway",
	"rlwy",
	"azure",
	"gcp",
	"cloudsql",
	"googleapis",
	"aiven",
	"digitalocean",
	"timescale",
	"crunchy",
	"heroku",
	"cockroach",
	"xata",
];

/**
 * Refuses any database that is not local: only localhost, dotted-decimal 127.0.0.0/8, `[::1]`, a unix
 * socket and a compose service name (one DNS label starting with a letter, so never a numeric or hex
 * IPv4) pass, never a host or database whose name looks like prod, staging or a cloud provider, and
 * never a URL parameter that can redirect the host (`host` other than one socket path, `hostaddr`,
 * `service`, `servicefile`) nor any parameter outside the connection ones (`port`, `user`, `password`,
 * `ssl*`, `application_name`, `connect_timeout`): the driver would send it as a server setting
 * (`client_encoding`, `options`). There is deliberately no override.
 * Contract: throws UnsafeTargetError on a refusal, UsageError on a malformed URL; opens nothing.
 */
export function assertLocalDatabase(url: string): void {
	const parsed = parseUrl(url);
	const host = parsed.hostname.toLowerCase();
	const database = decodeURIComponent(parsed.pathname.replace(/^\//, ""));

	assertNotDangerous("host", host);
	assertNotDangerous("database", database);
	assertNoHostRedirect(parsed.searchParams);

	if (host === "" && parsed.searchParams.has("host")) return;

	if (isLocalHost(host)) return;

	throw new UnsafeTargetError(
		`refused: host "${host}" is not local. khazad only runs on localhost, 127.x.x.x, [::1] or a compose service name (one label starting with a letter). Point --url at a local or disposable database.`,
	);
}

const LOOPBACK_V4 = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const SERVICE_NAME = /^[a-z][a-z0-9_-]*$/;
const REDIRECT_PARAMS = new Set(["hostaddr", "service", "servicefile"]);
const CONNECTION_PARAMS = new Set([
	"host",
	"port",
	"user",
	"password",
	"sslmode",
	"sslrootcert",
	"sslcert",
	"sslkey",
	"application_name",
	"connect_timeout",
]);

function isLocalHost(host: string): boolean {
	if (LOCAL_HOSTS.has(host)) return true;

	const loopback = LOOPBACK_V4.exec(host);

	if (loopback) return loopback.slice(1).every(isDecimalOctet);

	return SERVICE_NAME.test(host);
}

function isDecimalOctet(octet: string): boolean {
	const noOctalPrefix = octet === "0" || !octet.startsWith("0");

	return noOctalPrefix && Number(octet) <= 255;
}

function assertNoHostRedirect(params: URLSearchParams): void {
	const keys = [...params.keys()].map((key) => key.toLowerCase());
	const redirect = keys.find((key) => REDIRECT_PARAMS.has(key));

	if (redirect) throw redirectRefusal(redirect);

	const setting = keys.find((key) => !CONNECTION_PARAMS.has(key));

	if (setting)
		throw new UnsafeTargetError(
			`refused: the URL parameter "${setting}" is not allowed. The driver sends unknown parameters (and options) as server settings, which can change how the server reads SQL; khazad passes only ${[...CONNECTION_PARAMS].join(", ")}.`,
		);

	const hosts = [...params.entries()].filter(([key]) => key.toLowerCase() === "host").map(([, value]) => value);
	const [socket] = hosts;

	if (hosts.length === 0) return;

	if (hosts.length > 1 || socket === undefined || !socket.startsWith("/") || socket.includes(","))
		throw redirectRefusal("host");
}

function redirectRefusal(param: string): UnsafeTargetError {
	return new UnsafeTargetError(
		`refused: the URL parameter "${param}" can redirect the connection to another host. Put the local host in the URL authority (a unix socket goes alone in ?host=/path), with no override.`,
	);
}

function parseUrl(url: string): URL {
	try {
		return new URL(url);
	} catch {
		throw new UsageError("invalid database URL: expected postgres://user:password@host:port/database");
	}
}

function assertNotDangerous(label: string, value: string): void {
	if (DANGEROUS_NAME.test(value))
		throw new UnsafeTargetError(
			`refused: ${label} "${value}" looks like a production or staging database. khazad only measures on local databases, with no override.`,
		);

	const lower = value.toLowerCase();
	const cloud = CLOUD_MARKERS.find(
		(marker) => lower.split(/[^a-z0-9]+/).includes(marker) || lower.includes(`.${marker}.`),
	);

	if (cloud)
		throw new UnsafeTargetError(
			`refused: ${label} "${value}" looks like a cloud database (${cloud}). khazad only measures on local databases, with no override.`,
		);
}

interface ForbiddenRule {
	matches: (words: string[], statement: Token[]) => boolean;
	reason: string;
}

const LEXER_SETTINGS = ["standard_conforming_strings", "backslash_quote", "client_encoding"];

function changesLexerSetting(words: string[], statement: Token[]): boolean {
	const setNames = words[0] === "SET" && (words[1] === "NAMES" || words[2] === "NAMES");

	return (
		setNames ||
		statement.some((item) => {
			const text = item.text.toLowerCase();

			return (item.kind === "word" || item.kind === "string") && LEXER_SETTINGS.some((name) => text.includes(name));
		})
	);
}

const TRANSACTION_WORDS = new Set(["BEGIN", "START", "COMMIT", "END", "ROLLBACK", "ABORT", "SAVEPOINT", "RELEASE"]);

const FORBIDDEN_RULES: ForbiddenRule[] = [
	{
		matches: changesLexerSetting,
		reason:
			"standard_conforming_strings, backslash_quote and client_encoding (SET NAMES) change how the server reads the SQL that follows, so khazad keeps them at standard_conforming_strings on and client_encoding UTF8: remove the statement that names them.",
	},
	{
		matches: (words) => TRANSACTION_WORDS.has(words[0] ?? "") || (words[0] === "PREPARE" && words[1] === "TRANSACTION"),
		reason:
			"transaction control is owned by khazad: everything runs in one transaction that is always rolled back. Remove BEGIN/COMMIT/ROLLBACK/SAVEPOINT from the SQL.",
	},
	{
		matches: (words) => words.includes("CONCURRENTLY"),
		reason:
			"CONCURRENTLY cannot run in a transaction: test the plain CREATE INDEX (same plan, same size), and use CONCURRENTLY only in the real migration.",
	},
	{
		matches: (words) => words[0] === "VACUUM",
		reason:
			"VACUUM cannot run in a transaction: use ANALYZE <table> in --setup or --analyze <table> to refresh statistics.",
	},
	{
		matches: (words) => words[0] === "ALTER" && words[1] === "SYSTEM",
		reason: "ALTER SYSTEM changes the server configuration: use SET LOCAL <setting> = <value> in --setup instead.",
	},
	{
		matches: (words) => (words[0] === "CREATE" || words[0] === "DROP") && words[1] === "DATABASE",
		reason:
			"CREATE/DROP DATABASE cannot run in a transaction and is out of scope: create a disposable database yourself.",
	},
	{
		matches: (words) => words[0] === "CREATE" && words[1] === "EXTENSION",
		reason:
			"khazad never installs extensions: install it yourself on a disposable database (never a shared one), then rerun.",
	},
];

/**
 * Rejects SQL that would escape or break the rolled-back transaction (transaction control,
 * CONCURRENTLY, VACUUM, ALTER SYSTEM, CREATE/DROP DATABASE, CREATE EXTENSION) or change how the server
 * lexes strings (`standard_conforming_strings`, `backslash_quote`, named in a word or a literal).
 * Contract: throws a UsageError naming the origin and the alternative; returns the statements otherwise.
 */
export function assertSafeSql(sql: string, origin: string): Token[][] {
	const statements = splitStatements(tokenize(sql));

	for (const statement of statements) {
		const words = upperWords(statement);
		const rule = FORBIDDEN_RULES.find((candidate) => candidate.matches(words, statement));

		if (rule) throw new UsageError(`${origin}: ${rule.reason}`);
	}

	return statements;
}

const READ_STARTS = new Set(["SELECT", "WITH", "VALUES", "TABLE"]);
const WRITE_STARTS = new Set(["INSERT", "UPDATE", "DELETE", "MERGE"]);

/**
 * A user query that passed the guard: its text, how many `$n` parameters it takes, whether it reads, locks
 * rows or writes, and `line`, the 1-based line of the source text where the statement starts (after leading comments and blanks).
 */
export interface MeasuredQuery {
	text: string;
	paramCount: number;
	effect: StatementEffect;
	line: number;
}

/**
 * Validates the measured query: safe, exactly one statement, a SELECT-like or DML statement,
 * and DML or row locks only with `--write`.
 * Contract: returns the statement text without its trailing semicolon, its `$n` count and its starting line.
 */
export function assertMeasurableQuery(sql: string, origin: string, allowWrite: boolean): MeasuredQuery {
	const statement = singleStatement(sql, origin);

	assertMeasuredKind(statement, origin);

	const effect = statementEffect(statement);

	if (effect !== "read" && !allowWrite)
		throw new UsageError(
			`${origin}: the query writes or locks rows: add --write (it still runs in a transaction that is rolled back).`,
		);

	return {
		text: statementText(sql, statement),
		paramCount: maxParamIndex(statement),
		effect,
		line: lineAt(sql, statement[0]?.start ?? 0),
	};
}

function singleStatement(sql: string, origin: string): Token[] {
	const [statement, ...others] = assertSafeSql(sql, origin);

	if (!statement) throw new UsageError(`${origin}: the query is empty.`);

	if (others.length > 0)
		throw new UsageError(
			`${origin}: the measured query must be exactly one statement (found ${others.length + 1}). Move seeds, indexes and SET LOCAL to --setup.`,
		);

	return statement;
}

function assertMeasuredKind(statement: Token[], origin: string): void {
	const first = upperWords(statement)[0] ?? "";
	const startsWithParen = statement[0]?.text === "(";

	if (first === "EXPLAIN") throw new UsageError(`${origin}: pass the query without EXPLAIN, khazad adds it.`);

	if (!startsWithParen && !READ_STARTS.has(first) && !WRITE_STARTS.has(first))
		throw new UsageError(
			`${origin}: the measured query must be SELECT, WITH, VALUES, TABLE, INSERT, UPDATE, DELETE or MERGE (got ${first}). Put DDL in --setup.`,
		);
}

function lineAt(text: string, offset: number): number {
	return text.slice(0, offset).split("\n").length;
}
