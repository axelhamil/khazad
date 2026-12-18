import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CONTAINER_STOP_TIMEOUT } from "@packages/test/container";
import { commitSql } from "@packages/test/helpers";
import { startPgContainer } from "@packages/test/pg-server";
import { SQL } from "bun";
import {
	LOCK_MODES,
	LOCK_TABLE,
	type LockEntry,
	type LockMode,
	PG_VERSIONS,
	strongestLock,
	TRACE_SETUP,
	TRACE_TABLE,
	TRACE_TEARDOWN,
} from "../domain/lock-table.ts";

const CONTAINER_TIMEOUT = 120_000;

const VERSIONS = (process.env.KHAZAD_TRACE_PG ?? `${PG_VERSIONS.oldest},18`).split(",").map(Number);

interface Trace {
	lock: LockMode | undefined;
	rewrite: boolean;
	scan: boolean;
}

async function trace(url: string, entry: LockEntry): Promise<Trace> {
	await commitSql(url, [...TRACE_SETUP, ...(entry.setup ? [entry.setup] : [])].join(";\n"));

	const client = new SQL({ url, max: 1 });

	try {
		const before = await filenode(client);
		const reserved = await client.reserve();

		try {
			await reserved`BEGIN`;

			const scansBefore = await seqScans(reserved);

			await reserved.unsafe(entry.statement);

			const locks: { mode: string }[] = await reserved`
				SELECT mode FROM pg_locks
				WHERE pid = pg_backend_pid() AND locktype = 'relation' AND granted
					AND relation = ${TRACE_TABLE}::regclass`;

			return {
				lock: strongestLock(locks.flatMap(({ mode }) => LOCK_MODES.find((known) => known === mode) ?? [])),
				rewrite: (await filenode(reserved)) !== before,
				scan: (await seqScans(reserved)) > scansBefore,
			};
		} finally {
			await reserved`ROLLBACK`;
			reserved.release();
		}
	} finally {
		await client.unsafe(TRACE_TEARDOWN);
		await client.close();
	}
}

async function filenode(client: SQL): Promise<string> {
	const [row]: { node: string }[] = await client`SELECT pg_relation_filenode(${TRACE_TABLE}::regclass)::text AS node`;

	return row?.node ?? "";
}

async function seqScans(client: SQL): Promise<number> {
	const [row]: { scans: number }[] = await client`
		SELECT coalesce(sum(seq_scan), 0)::float8 AS scans FROM pg_stat_xact_user_tables WHERE relid = ${TRACE_TABLE}::regclass`;

	return row?.scans ?? 0;
}

for (const version of VERSIONS)
	describe(`lock table traced on PostgreSQL ${version}`, () => {
		let server: ReturnType<typeof startPgContainer> | undefined;

		beforeAll(() => {
			server = startPgContainer("khazad-trace", version);
		}, CONTAINER_TIMEOUT);

		afterAll(() => server?.stop(), CONTAINER_STOP_TIMEOUT);

		for (const entry of LOCK_TABLE.filter((candidate) => (candidate.since ?? PG_VERSIONS.oldest) <= version))
			test(`${entry.kind}: ${entry.lock}, rewrite ${entry.rewrite}, scan ${entry.scan}`, async () => {
				if (!server) throw new Error("no server");

				expect(await trace(server.url, entry)).toEqual({ lock: entry.lock, rewrite: entry.rewrite, scan: entry.scan });
			});
	});
