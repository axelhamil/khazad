import type { CallSite } from "@packages/kit/call-sites";
import { KhazadError, UsageError } from "@packages/kit/errors";
import { truncate } from "@packages/kit/format";
import type { CapturedQuery } from "@packages/kit/query-groups";
import { callMethod, importObject, tryResolve } from "@packages/kit/repo-modules";
import { isObject } from "@packages/kit/values";
import { assertSafeSql } from "@packages/pg/guard";

interface SqlQuery {
	sql: string;
	args: unknown[];
	argTypes: unknown[];
}

export interface Queryable {
	queryRaw(query: SqlQuery): Promise<unknown>;
	executeRaw(query: SqlQuery): Promise<unknown>;
	getConnectionInfo?(): unknown;
}

interface Capture {
	sink: CapturedQuery[];
	site: () => CallSite | undefined;
}

const ADAPTER_NAME = "@prisma/adapter-pg";
const NO_ROWS = { columnNames: [], columnTypes: [], rows: [] };
const CONNECTION_INFO = { supportsRelationJoins: true };

export const recordingQueryable: Queryable = {
	queryRaw: async () => NO_ROWS,
	executeRaw: async () => 0,
};

type Constructor = Parameters<typeof Reflect.construct>[0];

export interface RepoAdapter {
	PrismaPg: Constructor;
	Pool: Constructor;
}

export async function loadRepoAdapter(packageDir: string): Promise<RepoAdapter> {
	const adapterPath = tryResolve(ADAPTER_NAME, packageDir);
	const pgPath = tryResolve("pg", packageDir);

	if (!adapterPath || !pgPath)
		throw new UsageError(
			`prisma --run needs ${ADAPTER_NAME} and pg installed in ${packageDir}: khazad hands the repo's own adapter one connection it holds inside its rolled-back transaction, and runs nothing without it.`,
		);

	const PrismaPg = (await importObject(adapterPath)).PrismaPg;
	const pg = await importObject(pgPath);
	const Pool = isObject(pg.default) ? pg.default.Pool : pg.Pool;

	if (typeof PrismaPg !== "function" || typeof Pool !== "function")
		throw new KhazadError(`${ADAPTER_NAME} or pg of ${packageDir} exports no PrismaPg or Pool.`);

	return { PrismaPg, Pool };
}

export async function repoQueryable(repoAdapter: RepoAdapter, client: unknown): Promise<Queryable> {
	const pool = singleConnectionPool(repoAdapter.Pool, client);
	const factory: unknown = Reflect.construct(repoAdapter.PrismaPg, [pool]);
	const adapter = await callMethod(factory, "connect", []);

	if (!isQueryable(adapter)) throw new KhazadError(`${ADAPTER_NAME} gave an adapter without queryRaw/executeRaw.`);

	return adapter;
}

function singleConnectionPool(Pool: Constructor, client: unknown): object {
	const pool: unknown = Reflect.construct(Pool, [{ max: 1 }]);

	if (!isObject(pool)) throw new KhazadError("the repo's pg Pool is not an object.");

	Reflect.set(pool, "query", (...args: unknown[]) => callMethod(client, "query", args));
	Reflect.set(pool, "connect", async () => {
		throw new KhazadError("Prisma asked for a second connection: khazad holds one, inside its transaction.");
	});

	return pool;
}

function isQueryable(value: unknown): value is Queryable {
	return isObject(value) && typeof value.queryRaw === "function" && typeof value.executeRaw === "function";
}

export function khazadAdapterFactory(inner: Queryable, capture: Capture): object {
	const adapter = khazadAdapter(inner, capture);

	return { provider: "postgres", adapterName: ADAPTER_NAME, connect: async () => adapter };
}

function khazadAdapter(inner: Queryable, capture: Capture): object {
	const queryable = capturing(inner, capture);
	const savepoint: RunSavepoint = (text) => inner.executeRaw({ sql: text, args: [], argTypes: [] });
	let depth = 0;

	const onEnd = () => {
		depth -= 1;
	};
	const startTransaction = async () => {
		depth += 1;

		const name = `khazad_user_${depth}`;

		await savepoint(`SAVEPOINT ${name}`);

		return { ...queryable, ...savepointTransaction(name, savepoint, onEnd) };
	};

	return {
		...queryable,
		startTransaction,
		executeScript: async () => {
			throw new UsageError("khazad runs no Prisma script (migrations): measure queries only.");
		},
		getConnectionInfo: () => inner.getConnectionInfo?.() ?? CONNECTION_INFO,
		dispose: async () => undefined,
	};
}

type RunSavepoint = (text: string) => Promise<unknown>;

function savepointTransaction(name: string, savepoint: RunSavepoint, onEnd: () => void) {
	const end = async (text: string) => {
		onEnd();
		await savepoint(text);
	};

	return {
		options: { usePhantomQuery: true },
		commit: () => end(`RELEASE SAVEPOINT ${name}`),
		rollback: () => end(`ROLLBACK TO SAVEPOINT ${name}`),
		createSavepoint: (nested: string) => savepoint(`SAVEPOINT ${nested}`),
		rollbackToSavepoint: (nested: string) => savepoint(`ROLLBACK TO SAVEPOINT ${nested}`),
		releaseSavepoint: (nested: string) => savepoint(`RELEASE SAVEPOINT ${nested}`),
	};
}

function capturing(inner: Queryable, capture: Capture) {
	const record = (query: SqlQuery) => {
		assertSafeSql(
			query.sql,
			`the snippet sent "${truncate(query.sql, 40)}" (use prisma.$transaction, it becomes a savepoint)`,
		);
		capture.sink.push({ sql: query.sql, params: jsonArgs(query.args), location: capture.site() });
	};

	return {
		provider: "postgres",
		adapterName: ADAPTER_NAME,
		queryRaw: async (query: SqlQuery) => {
			record(query);

			return inner.queryRaw(query);
		},
		executeRaw: async (query: SqlQuery) => {
			record(query);

			return inner.executeRaw(query);
		},
	};
}

function jsonArgs(args: unknown[]): unknown[] {
	return args.map((arg) => {
		if (arg instanceof Date) return arg.toISOString();

		if (typeof arg === "bigint") return String(arg);

		return arg;
	});
}
