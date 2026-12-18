import { type CommandContext, stringOption } from "@packages/kit/command";
import { KhazadError } from "@packages/kit/errors";
import { callMethod, importObject, resolveFrom } from "@packages/kit/repo-modules";
import { statementText } from "@packages/kit/sql-text";
import { isObject } from "@packages/kit/values";
import { SQL } from "bun";
import {
	bunSqlOptions,
	DEFAULT_TIMEOUTS,
	extendedOnly,
	runStatements,
	SESSION_CHECK_SQL,
	sessionCheckFailure,
	type TransactionTimeouts,
	tagged,
	transactionPreamble,
} from "./connection.ts";
import { assertLocalDatabase, assertSafeSql } from "./guard.ts";
import { resolveDatabaseUrl } from "./url.ts";

/** The PostgreSQL driver a repo's ORM runs on: `pg`, `postgres` or Bun.SQL. */
export type RepoDriver = "node-postgres" | "postgres-js" | "bun-sql";

/**
 * Raw connection opened with the repo's own driver, so an ORM run on it behaves exactly as in the app.
 * `exec` sends khazad's own statements (BEGIN, SET LOCAL, ROLLBACK) on it; `statement` sends one user
 * statement alone in the extended protocol where the driver allows it (Bun.SQL through `runStatements`,
 * node-postgres with `queryMode: "extended"`, postgres.js `unsafe` without `.simple()`), so the server
 * refuses a text carrying two commands. `client` is what the ORM is handed.
 */
export interface RawConnection {
	client: unknown;
	exec(text: string): Promise<void>;
	statement(text: string): Promise<void>;
	close(): Promise<void>;
}

/** A setup script run before the snippet, with the label its errors name. */
export interface RunSetup {
	label: string;
	sql: string;
}

/** What a rolled-back snippet run needs besides the connection: the setups and the seed they run with. */
export interface RolledBackRun {
	setups: RunSetup[];
	setupSeed: number;
}

/**
 * The guarded URL of a snippet run: the session opens first (same URL resolution and guard as every
 * command), then the URL is guarded again before the repo's driver connects.
 * Contract: throws UnsafeTargetError for a non-local URL.
 */
export async function guardedRunUrl<TSession>(context: CommandContext<TSession>): Promise<string> {
	await context.connect();

	const url = resolveDatabaseUrl(stringOption(context.values, "url"), context.cwd).url;

	assertLocalDatabase(url);

	return url;
}

/**
 * Opens one dedicated connection with the repo's driver (`orm` names the library in resolve errors)
 * on an already guarded URL.
 */
export async function openRawConnection(
	driver: RepoDriver,
	packageDir: string,
	url: string,
	orm: string,
): Promise<RawConnection> {
	if (driver === "bun-sql") return openBunSql(url);

	if (driver === "node-postgres") return openNodePostgres(packageDir, url, orm);

	return openPostgresJs(packageDir, url, orm);
}

/**
 * Runs `work` inside khazad's transaction on a raw connection: the preamble (`transactionPreamble`,
 * write mode, the --timeout and --lock-timeout of the context), the setups statement by statement with
 * `setseed` first, then `work`, then a session check that fails the run (exit 4) when the transaction
 * ended. Contract: always ROLLBACK and close the connection, whatever `work` does.
 */
export async function runRolledBack<T, TSession>(
	connection: RawConnection,
	context: CommandContext<TSession>,
	run: RolledBackRun,
	work: () => Promise<T>,
): Promise<T> {
	try {
		for (const statement of transactionPreamble("write", timeoutsOf(context))) await connection.exec(tagged(statement));

		if (run.setups.length > 0) await connection.exec(tagged(`SELECT setseed(${run.setupSeed})`));

		for (const setup of run.setups) await runSetup(connection, setup);

		const result = await work();

		await assertSessionIntact(connection, "the snippet");

		return result;
	} finally {
		await connection.exec(tagged("ROLLBACK")).catch(() => undefined);
		await connection.close();
	}
}

function timeoutsOf<TSession>(context: CommandContext<TSession>): TransactionTimeouts {
	return {
		statementTimeout: stringOption(context.values, "timeout") ?? DEFAULT_TIMEOUTS.statementTimeout,
		lockTimeout: stringOption(context.values, "lock-timeout") ?? DEFAULT_TIMEOUTS.lockTimeout,
	};
}

async function runSetup(connection: RawConnection, setup: RunSetup): Promise<void> {
	const statements = assertSafeSql(setup.sql, setup.label);

	await assertSessionIntact(connection, setup.label);

	for (const statement of statements) await connection.statement(tagged(statementText(setup.sql, statement)));

	await assertSessionIntact(connection, setup.label);
}

async function assertSessionIntact(connection: RawConnection, origin: string): Promise<void> {
	try {
		await connection.exec(tagged(SESSION_CHECK_SQL));
	} catch (error) {
		throw sessionCheckFailure(error, origin);
	}
}

async function openBunSql(url: string): Promise<RawConnection> {
	const client = new SQL(bunSqlOptions(url));
	const reserved = await client.reserve();

	return {
		client: extendedOnly(reserved),
		exec: async (text) => {
			await reserved.unsafe(text).simple();
		},
		statement: async (text) => {
			await runStatements(reserved, [text]);
		},
		close: async () => {
			reserved.release();
			await client.close();
		},
	};
}

async function openNodePostgres(packageDir: string, url: string, orm: string): Promise<RawConnection> {
	const pg = await importObject(resolveFrom("pg", packageDir, orm));
	const ClientClass = isObject(pg.default) ? pg.default.Client : pg.Client;

	if (typeof ClientClass !== "function") throw new KhazadError("the repo's pg module exports no Client.");

	const client: unknown = Reflect.construct(ClientClass, [{ connectionString: url }]);

	await callMethod(client, "connect", []);

	return {
		client,
		exec: async (text) => {
			await callMethod(client, "query", [text]);
		},
		statement: async (text) => {
			await callMethod(client, "query", [{ text, queryMode: "extended" }]);
		},
		close: async () => {
			await callMethod(client, "end", []);
		},
	};
}

async function openPostgresJs(packageDir: string, url: string, orm: string): Promise<RawConnection> {
	const postgresModule = await importObject(resolveFrom("postgres", packageDir, orm));
	const factory = postgresModule.default;

	if (typeof factory !== "function") throw new KhazadError("the repo's postgres module exports no default factory.");

	const pool: unknown = factory(url, { max: 1, prepare: false });
	const reserved: unknown = await callMethod(pool, "reserve", []);

	return {
		client: reserved,
		exec: async (text) => {
			await callMethod(reserved, "unsafe", [text]);
		},
		statement: async (text) => {
			await callMethod(reserved, "unsafe", [text]);
		},
		close: async () => {
			await callMethod(reserved, "release", []);
			await callMethod(pool, "end", []);
		},
	};
}
