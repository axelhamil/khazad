import { resolve } from "node:path";
import { type CommandContext, flagOption, listOption, stringOption } from "@packages/kit/command";
import { KhazadError, UsageError } from "@packages/kit/errors";
import { truncate } from "@packages/kit/format";
import { statementText } from "@packages/kit/sql-text";
import { isObject, type JsonObject } from "@packages/kit/values";
import {
	DEFAULT_TIMEOUTS,
	SESSION_CHECK_SQL,
	type Session,
	sessionCheckFailure,
	type TransactionTimeouts,
	transactionPreamble,
} from "@packages/pg/connection";
import { assertLocalDatabase, assertSafeSql } from "@packages/pg/guard";
import { resolveDatabaseUrl } from "@packages/pg/url";
import type { QueryMeasurer } from "../application/ports/query-measurer.port.ts";
import type { CallSite } from "../domain/call-site.ts";
import { callSiteTracker } from "./call-sites.ts";
import {
	type CapturedQuery,
	importUserFile,
	loadRepoDrizzle,
	loadSchema,
	openRawConnection,
	type RawConnection,
	type RepoDrizzle,
} from "./drizzle-runtime.ts";

/**
 * Loads the repo's Drizzle and runs the snippet in build mode (toSQL on drizzle.mock) or, with --run,
 * on a real rolled-back connection with every query captured. Uses --schema, --driver and --run.
 */
export async function captureDrizzle(
	measurer: QueryMeasurer,
	context: CommandContext<Session>,
	snippetPath: string,
	repoDir: string,
): Promise<{ repo: RepoDrizzle; captured: Captured }> {
	const repo = await loadRepoDrizzle(resolve(context.cwd, repoDir), stringOption(context.values, "driver"));
	const schema = await loadSchema(listOption(context.values, "schema"), context.cwd);
	const snippet = await loadSnippet(snippetPath, context.cwd);
	const captured = flagOption(context.values, "run")
		? await runMode(measurer, context, repo, schema, snippet)
		: await buildMode(repo, schema, snippet);

	return { repo, captured };
}

type Snippet = (input: JsonObject) => unknown;

async function loadSnippet(path: string, cwd: string): Promise<Snippet> {
	const loaded = await importUserFile(path, cwd);
	const main = loaded.default;

	if (typeof main !== "function") throw new UsageError(`${path} must export default a function ({ db, orm }) => ...`);

	return (input) => main(input);
}

export interface Captured {
	mode: "build" | "run";
	queries: CapturedQuery[];
	before?: CapturedQuery;
	after?: CapturedQuery;
}

function capturingLogger(
	sink: CapturedQuery[],
	internal: { active: boolean },
	callSite: () => CallSite | undefined = () => undefined,
) {
	return {
		logQuery: (query: string, params: unknown[]) => {
			if (internal.active) return;

			assertSafeSql(query, `the snippet sent "${truncate(query, 40)}" (use db.transaction, it becomes a savepoint)`);
			sink.push({ sql: query, params: [...params], location: callSite() });
		},
	};
}

async function buildMode(repo: RepoDrizzle, schema: JsonObject | undefined, snippet: Snippet): Promise<Captured> {
	if (!repo.mock)
		throw new KhazadError(
			`drizzle-orm ${repo.version} has no drizzle.mock(): use --run (real connection, rolled back).`,
		);

	const logged: CapturedQuery[] = [];
	const db = repo.mock({
		schema,
		logger: capturingLogger(logged, { active: false }),
	});

	try {
		const result = await snippet({
			db,
			orm: repo.orm,
			pgCore: repo.pgCore,
			schema: schema ?? {},
		});

		return fromResult(result);
	} catch (error) {
		const last = logged[logged.length - 1];

		if (last) return { mode: "build", queries: [last] };

		throw error;
	}
}

function fromResult(result: unknown): Captured {
	if (isObject(result) && "before" in result && "after" in result)
		return {
			mode: "build",
			queries: [],
			before: toSql(result.before, "before"),
			after: toSql(result.after, "after"),
		};

	const items = Array.isArray(result) ? result : [result];

	return {
		mode: "build",
		queries: items.map((item, index) => toSql(item, `item ${index}`)),
	};
}

function toSql(builder: unknown, label: string): CapturedQuery {
	const method = isObject(builder) ? builder.toSQL : undefined;

	if (!isObject(builder) || typeof method !== "function")
		throw new UsageError(
			`${label}: the snippet must return a Drizzle query builder (something with .toSQL()), an array of them, or { before, after }.`,
		);

	const output: unknown = Reflect.apply(method, builder, []);

	if (!isObject(output) || typeof output.sql !== "string" || !Array.isArray(output.params))
		throw new UsageError(`${label}: .toSQL() returned no { sql, params }.`);

	return { sql: output.sql, params: output.params };
}

async function runMode(
	measurer: QueryMeasurer,
	context: CommandContext<Session>,
	repo: RepoDrizzle,
	schema: JsonObject | undefined,
	snippet: Snippet,
): Promise<Captured> {
	await context.connect();

	const url = resolveDatabaseUrl(stringOption(context.values, "url"), context.cwd).url;

	assertLocalDatabase(url);

	const connection = await openRawConnection(repo, url);
	const queries: CapturedQuery[] = [];
	const internal = { active: false };

	try {
		for (const statement of transactionPreamble("write", timeoutsOf(context))) await connection.exec(statement);

		const setups = measurer.setups(context);

		if (setups.length > 0) await connection.exec(`SELECT setseed(${measurer.setupSeed})`);

		for (const setup of setups) await runSetup(connection, setup);

		const sites = callSiteTracker(context.cwd);
		const drizzle = repo.drizzle({
			client: connection.client,
			schema,
			logger: capturingLogger(queries, internal, sites.current),
		});
		const db = isObject(drizzle) ? sites.track(drizzle) : drizzle;

		installSavepointTransactions(db, repo, internal);
		await snippet({
			db,
			orm: repo.orm,
			pgCore: repo.pgCore,
			schema: schema ?? {},
		});
		await assertSessionIntact(connection, "the snippet");

		return { mode: "run", queries };
	} finally {
		await connection.exec("ROLLBACK").catch(() => undefined);
		await connection.close();
	}
}

function timeoutsOf(context: CommandContext<Session>): TransactionTimeouts {
	return {
		statementTimeout: stringOption(context.values, "timeout") ?? DEFAULT_TIMEOUTS.statementTimeout,
		lockTimeout: stringOption(context.values, "lock-timeout") ?? DEFAULT_TIMEOUTS.lockTimeout,
	};
}

async function runSetup(connection: RawConnection, setup: { label: string; sql: string }): Promise<void> {
	const statements = assertSafeSql(setup.sql, setup.label);

	await assertSessionIntact(connection, setup.label);

	for (const statement of statements) await connection.statement(statementText(setup.sql, statement));

	await assertSessionIntact(connection, setup.label);
}

async function assertSessionIntact(connection: RawConnection, origin: string): Promise<void> {
	try {
		await connection.exec(SESSION_CHECK_SQL);
	} catch (error) {
		throw sessionCheckFailure(error, origin);
	}
}

function installSavepointTransactions(db: unknown, repo: RepoDrizzle, internal: { active: boolean }): void {
	if (!isObject(db)) return;

	const execute = Reflect.get(db, "execute");
	const raw =
		isObject(repo.orm.sql) || typeof repo.orm.sql === "function" ? Reflect.get(repo.orm.sql, "raw") : undefined;
	const RollbackError = repo.orm.TransactionRollbackError;
	let depth = 0;

	if (typeof execute !== "function" || typeof raw !== "function") return;

	const run = async (text: string) => {
		internal.active = true;

		try {
			await Reflect.apply(execute, db, [raw(text)]);
		} finally {
			internal.active = false;
		}
	};

	const transaction = async (work: unknown) => {
		if (typeof work !== "function") throw new KhazadError("db.transaction expects a callback.");

		depth += 1;

		const name = `khazad_user_${depth}`;
		const tx = new Proxy(db, {
			get: (target, property) =>
				property === "rollback" ? () => rollback(RollbackError) : Reflect.get(target, property),
		});

		await run(`SAVEPOINT ${name}`);

		try {
			const result: unknown = await work(tx);

			await run(`RELEASE SAVEPOINT ${name}`);

			return result;
		} catch (error) {
			await run(`ROLLBACK TO SAVEPOINT ${name}`);
			throw error;
		} finally {
			depth -= 1;
		}
	};

	Reflect.set(db, "transaction", transaction);
}

function rollback(RollbackError: unknown): never {
	if (typeof RollbackError === "function") throw Reflect.construct(RollbackError, []);

	throw new KhazadError("rollback");
}

export interface QueryGroup {
	sql: string;
	count: number;
	first: CapturedQuery;
}

/**
 * Groups captured queries by normalized SQL (whitespace collapsed): a statement executed K times
 * with different params is the N+1 signature.
 */
export function groupQueries(queries: CapturedQuery[]): QueryGroup[] {
	const groups = new Map<string, QueryGroup>();

	for (const query of queries) {
		const key = query.sql.replace(/\s+/g, " ").trim();
		const group = groups.get(key);

		if (group) group.count += 1;
		else groups.set(key, { sql: key, count: 1, first: query });
	}

	return [...groups.values()];
}
