import { resolve } from "node:path";
import { type CallSite, callSiteTracker } from "@packages/kit/call-sites";
import { type CommandContext, flagOption, listOption, stringOption } from "@packages/kit/command";
import { KhazadError, UsageError } from "@packages/kit/errors";
import { truncate } from "@packages/kit/format";
import type { CapturedQuery } from "@packages/kit/query-groups";
import { importUserFile } from "@packages/kit/repo-modules";
import { isObject, type JsonObject } from "@packages/kit/values";
import type { Session } from "@packages/pg/connection";
import { assertSafeSql } from "@packages/pg/guard";
import { guardedRunUrl, openRawConnection, type RunSetup, runRolledBack } from "@packages/pg/repo-driver";
import type { QueryMeasurer } from "../application/ports/query-measurer.port.ts";
import { loadRepoDrizzle, loadSchema, type RepoDrizzle } from "./drizzle-runtime.ts";

export async function captureDrizzle(
	measurer: QueryMeasurer,
	context: CommandContext<Session>,
	snippetPath: string,
	repoDir: string,
	scaleScript?: RunSetup,
): Promise<{ repo: RepoDrizzle; captured: Captured }> {
	const repo = await loadRepoDrizzle(resolve(context.cwd, repoDir), stringOption(context.values, "driver"));
	const schema = await loadSchema(listOption(context.values, "schema"), context.cwd);
	const snippet = await loadSnippet(snippetPath, context.cwd);
	const captured = flagOption(context.values, "run")
		? await runMode(measurer, context, repo, schema, snippet, scaleScript)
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
	scaleScript?: RunSetup,
): Promise<Captured> {
	const url = await guardedRunUrl(context);
	const connection = await openRawConnection(repo.driver, repo.packageDir, url, "Drizzle");
	const queries: CapturedQuery[] = [];
	const internal = { active: false };
	const setups = scaleScript ? [...measurer.setups(context), scaleScript] : measurer.setups(context);
	const run = { setups, setupSeed: measurer.setupSeed };

	return runRolledBack(connection, context, run, async (): Promise<Captured> => {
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

		return { mode: "run", queries };
	});
}

function installSavepointTransactions(db: unknown, repo: RepoDrizzle, internal: { active: boolean }): void {
	const run = isObject(db) ? internalRunner(db, repo.orm, internal) : undefined;

	if (!isObject(db) || !run) return;

	Reflect.set(db, "transaction", savepointTransaction(db, run, repo.orm.TransactionRollbackError));
}

type RunInternal = (text: string) => Promise<void>;

function internalRunner(db: JsonObject, orm: JsonObject, internal: { active: boolean }): RunInternal | undefined {
	const execute = Reflect.get(db, "execute");
	const raw = isObject(orm.sql) || typeof orm.sql === "function" ? Reflect.get(orm.sql, "raw") : undefined;

	if (typeof execute !== "function" || typeof raw !== "function") return undefined;

	return async (text) => {
		internal.active = true;

		try {
			await Reflect.apply(execute, db, [raw(text)]);
		} finally {
			internal.active = false;
		}
	};
}

function savepointTransaction(db: JsonObject, run: RunInternal, RollbackError: unknown) {
	let depth = 0;

	return async (work: unknown): Promise<unknown> => {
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
}

function rollback(RollbackError: unknown): never {
	if (typeof RollbackError === "function") throw Reflect.construct(RollbackError, []);

	throw new KhazadError("rollback");
}
