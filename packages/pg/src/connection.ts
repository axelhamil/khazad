import { DatabaseError, describeError, UsageError } from "@packages/kit/errors";
import { splitStatements, statementText, tokenize } from "@packages/kit/sql-text";
import { type ReservedSQL, SQL } from "bun";
import { type Capabilities, detectCapabilities } from "./capabilities.ts";
import { assertLocalDatabase } from "./guard.ts";
import { assertDisposableServer } from "./server-guard.ts";
import { maskUrl, type ResolvedUrl } from "./url.ts";

/** One result row keyed by column name, values as the driver returns them (int8 and numeric as strings). */
export type Row = Record<string, unknown>;

/** A result as the server wrote it: the text of every value, by position, so two columns may share a name. */
export interface TextRows {
	columns: string[];
	rows: (string | null)[][];
}

/** `read` opens `BEGIN READ ONLY`, `write` a plain `BEGIN`; both always end with ROLLBACK. */
export type TransactionMode = "read" | "write";

/**
 * Statements available inside a khazad transaction. There is no commit: the transaction always ends
 * with ROLLBACK when the work returns or throws. User SQL goes through `script` (several statements)
 * or `command` (one statement): each statement is its own extended-protocol query, so the server
 * itself refuses a text carrying two commands, whatever the tokenizer saw. `script` refuses to run
 * once `standard_conforming_strings` is off or `client_encoding` is not UTF8 (the guard lexes with
 * those), and fails when a script ended the transaction. `rows` is for khazad's own SQL, `texts` for its
 * own SQL (an EXECUTE) whose values are compared: `rows` rounds a timestamp and merges columns of one name.
 */
export interface Tx {
	rows(text: string, params?: unknown[]): Promise<Row[]>;
	texts(text: string): Promise<TextRows>;
	command(text: string): Promise<Row[]>;
	script(text: string): Promise<void>;
	attempt(text: string): Promise<boolean>;
}

/**
 * One reserved connection to a guarded local database. Contract: every unit of work runs in
 * `transaction`, which rolls back; `close` releases the connection.
 */
export interface Session {
	readonly capabilities: Capabilities;
	readonly origin: { url: string; source: string };
	transaction<T>(mode: TransactionMode, work: (tx: Tx) => Promise<T>): Promise<T>;
	close(): Promise<void>;
}

/** The `SET LOCAL` timeouts of every khazad transaction, durations such as `30s`, `500ms` or `2min`. */
export interface TransactionTimeouts {
	statementTimeout: string;
	lockTimeout: string;
}

/** The timeouts when `--timeout` and `--lock-timeout` are not given: the one place these defaults live. */
export const DEFAULT_TIMEOUTS: TransactionTimeouts = {
	statementTimeout: "30s",
	lockTimeout: "2s",
};

/** Inputs of `openSession`: the resolved URL and the `SET LOCAL` timeouts applied to every transaction. */
export interface SessionOptions extends TransactionTimeouts {
	resolved: ResolvedUrl;
}

const DURATION = /^\d+(ms|s|min)?$/;

/**
 * The comment khazad appends to every statement it sends, its own reads and the copies of the user's SQL
 * it runs (setups, `--index`, the PREPARE of the measured query), so `statements` and the autopilot can
 * leave them out of `pg_stat_statements`. Trailing, on its own line: PostgreSQL 18 drops a leading comment
 * from the stored text, every version keeps a trailing one, and a final `--` comment cannot swallow it.
 */
export const KHAZAD_SQL_TAG = "/* khazad */";

/** `text` with `KHAZAD_SQL_TAG` appended on its own line. Contract: one statement in, the same statement out. */
export function tagged(text: string): string {
	return `${text}\n${KHAZAD_SQL_TAG}`;
}

const OPEN_MARKER = "khazad.transaction";

/**
 * The statements that open every khazad transaction, whatever the connection (the session's reserved
 * one or a Drizzle `--run` driver): BEGIN, the timeouts, `standard_conforming_strings` on and
 * `client_encoding` UTF8 (the guard lexes with those), then the `khazad.transaction` marker that
 * `SESSION_CHECK_SQL` reads. Contract: run in order, each alone; the caller ends with ROLLBACK.
 */
export function transactionPreamble(mode: TransactionMode, timeouts: TransactionTimeouts): string[] {
	return [
		mode === "read" ? "BEGIN READ ONLY" : "BEGIN",
		`SET LOCAL statement_timeout = '${timeouts.statementTimeout}'`,
		`SET LOCAL lock_timeout = '${timeouts.lockTimeout}'`,
		"SET LOCAL standard_conforming_strings = on",
		"SET LOCAL client_encoding = 'UTF8'",
		`SET LOCAL ${OPEN_MARKER} = 'on'`,
	];
}

/**
 * One statement that fails when the transaction opened by `transactionPreamble` ended
 * (`khazad_transaction_ended`) or when a lexer setting it forces was changed
 * (`khazad_lexer_settings_changed`); it returns nothing otherwise. Map its failure with
 * `sessionCheckFailure`.
 */
export const SESSION_CHECK_SQL = `DO $$ BEGIN
	IF current_setting('${OPEN_MARKER}', true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'khazad_transaction_ended'; END IF;
	IF current_setting('standard_conforming_strings') <> 'on' OR current_setting('client_encoding') <> 'UTF8'
	THEN RAISE EXCEPTION 'khazad_lexer_settings_changed'; END IF;
END $$`;

/**
 * Maps a failure of `SESSION_CHECK_SQL` run after or before `origin` (a script, a setup, the snippet):
 * an ended transaction is a DatabaseError (exit 4, something may be committed), a changed lexer setting
 * a UsageError (exit 2, the user's SQL changed it). Contract: any other error (lost connection,
 * statement_timeout, aborted transaction) is returned unchanged, so it keeps its own kind.
 */
export function sessionCheckFailure(error: unknown, origin: string): unknown {
	const message = describeError(error);

	if (message.includes("khazad_transaction_ended"))
		return new DatabaseError(
			`${origin} ended the transaction: what ran before may be committed. khazad stops; check the database.`,
		);

	if (message.includes("khazad_lexer_settings_changed"))
		return new UsageError(
			`standard_conforming_strings or client_encoding was changed by ${origin} or a statement before it: khazad reads SQL with standard_conforming_strings on and client_encoding UTF8, so it refuses to run more. Remove the statement that changes it.`,
		);

	return error;
}

/**
 * Options of every Bun.SQL client khazad opens on a guarded URL: one connection, no implicit prepared
 * statement (they outlive the rollback), a 10 s connection timeout. Contract: the URL is already guarded.
 */
export function bunSqlOptions(url: string): SQL.Options {
	return {
		url,
		max: 1,
		prepare: false,
		connectionTimeout: 10,
	};
}

/**
 * Opens one dedicated connection to a guarded local database, refuses a server that shows it is live or
 * managed (`assertDisposableServer`, the first statement sent), then reads its capabilities.
 * Contract: throws UnsafeTargetError for a non-local URL (before any connection) or a refused server (the
 * connection is closed), UsageError for a bad timeout, DatabaseError for an unreachable server.
 */
export async function openSession(options: SessionOptions): Promise<Session> {
	assertLocalDatabase(options.resolved.url);
	assertDuration("--timeout", options.statementTimeout);
	assertDuration("--lock-timeout", options.lockTimeout);

	const client = new SQL(bunSqlOptions(options.resolved.url));
	const connection = await reserve(client, options.resolved.url);
	const transaction = transactionRunner(connection, options);
	const close = async () => {
		connection.release();
		await client.close();
	};
	const capabilities = await transaction("read", guardedCapabilities).catch(async (error: unknown) => {
		await close();

		throw error;
	});

	return {
		capabilities,
		origin: {
			url: maskUrl(options.resolved.url),
			source: options.resolved.source,
		},
		transaction,
		close,
	};
}

async function guardedCapabilities(tx: Tx): Promise<Capabilities> {
	await assertDisposableServer(tx.rows);

	return detectCapabilities(tx);
}

function assertDuration(flag: string, value: string): void {
	if (!DURATION.test(value))
		throw new UsageError(`${flag} expects a duration such as 30s, 500ms or 2min (got "${value}").`);
}

async function reserve(client: SQL, url: string): Promise<ReservedSQL> {
	try {
		return await client.reserve();
	} catch (error) {
		const reason = describeError(error);

		throw new DatabaseError(`cannot connect to ${maskUrl(url)}: ${reason}. Is the local database running?`);
	}
}

function transactionRunner(connection: ReservedSQL, options: SessionOptions) {
	const tx: Tx = {
		rows: (text, params) => connection.unsafe<Row[]>(tagged(text), params ?? []),
		texts: (text) => textRows(connection, text),
		command: async (text) => {
			const [rows = []] = await runStatements(connection, [tagged(text)]);

			return rows;
		},
		script: async (text) => {
			await assertSessionIntact(connection);
			await runStatements(connection, statementsOf(text).map(tagged));
			await assertSessionIntact(connection);
		},
		attempt: (text) => attemptInSavepoint(connection, text),
	};

	return async <T>(mode: TransactionMode, work: (tx: Tx) => Promise<T>): Promise<T> => {
		try {
			for (const statement of transactionPreamble(mode, options)) await connection.unsafe(tagged(statement));

			await attemptInSavepoint(connection, "SET LOCAL track_io_timing = on");

			return await work(tx);
		} finally {
			await connection.unsafe(tagged("ROLLBACK")).catch(() => undefined);
			await connection.unsafe(tagged("DEALLOCATE ALL")).catch(() => undefined);
		}
	};
}

async function textRows(connection: ReservedSQL, text: string): Promise<TextRows> {
	const result = await connection.unsafe<(Uint8Array | null)[][]>(tagged(text)).raw();
	const decoder = new TextDecoder();

	return {
		columns: (result.columns ?? []).map(({ name }) => name),
		rows: result.map((row) => row.map((value) => (value === null ? null : decoder.decode(value)))),
	};
}

async function assertSessionIntact(connection: ReservedSQL): Promise<void> {
	try {
		await connection.unsafe(tagged(SESSION_CHECK_SQL));
	} catch (error) {
		throw sessionCheckFailure(error, "a script");
	}
}

function statementsOf(text: string): string[] {
	return splitStatements(tokenize(text)).map((statement) => statementText(text, statement));
}

/**
 * Runs each statement as its own extended-protocol query (Parse/Bind/Execute, no parameter), in order,
 * on the open transaction, and returns their rows. A text the caller split wrong, carrying two commands,
 * is refused by the server ("cannot insert multiple commands into a prepared statement") before anything
 * of it runs. Bun.SQL sends a parameterless `unsafe` with the simple protocol, so this goes through its
 * tagged-template call with a one-string template.
 */
export async function runStatements(connection: ReservedSQL, statements: string[]): Promise<Row[][]> {
	const results: Row[][] = [];

	for (const text of statements) results.push(await extendedQuery(connection, text));

	return results;
}

/**
 * The reserved connection as handed to code khazad does not write (a Drizzle `--run` snippet): every
 * call behaves as on the connection, except a parameterless `unsafe(text)`, which Bun.SQL would send
 * with the simple protocol, goes as one extended-protocol query, so the server refuses a text carrying
 * two commands. With parameters Bun.SQL already uses the extended protocol.
 */
export function extendedOnly(connection: ReservedSQL): ReservedSQL {
	const unsafe = (text: string, params?: unknown[]) =>
		params && params.length > 0 ? connection.unsafe(text, params) : extendedQuery(connection, text);

	return new Proxy(connection, {
		get: (target, property) => {
			if (property === "unsafe") return unsafe;

			const value: unknown = Reflect.get(target, property);

			return typeof value === "function" ? value.bind(target) : value;
		},
	});
}

function extendedQuery(connection: ReservedSQL, text: string) {
	return connection<Row[]>(templateOf(text));
}

function templateOf(text: string): TemplateStringsArray {
	const strings = [text];

	Object.defineProperty(strings, "raw", { value: [text] });

	if (!isTemplate(strings)) throw new Error("unreachable: a one-string template");

	return strings;
}

function isTemplate(value: unknown): value is TemplateStringsArray {
	return Array.isArray(value) && "raw" in value;
}

async function attemptInSavepoint(connection: ReservedSQL, text: string): Promise<boolean> {
	await connection.unsafe(tagged("SAVEPOINT khazad_attempt"));

	try {
		await connection.unsafe(tagged(text));
		await connection.unsafe(tagged("RELEASE SAVEPOINT khazad_attempt"));

		return true;
	} catch {
		await connection.unsafe(tagged("ROLLBACK TO SAVEPOINT khazad_attempt"));
		await connection.unsafe(tagged("RELEASE SAVEPOINT khazad_attempt"));

		return false;
	}
}
