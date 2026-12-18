import { UsageError } from "@packages/kit/errors";
import { isObject } from "@packages/kit/values";
import { commitSql } from "@packages/test/helpers";
import { SQL } from "bun";
import { EVAL_SCHEMA, EVAL_SECURITY, EVAL_SEED } from "./defects.ts";

const EVAL_DATABASE = "khazad_eval";
const EVAL_MARK = "created by khazad bench:run";

/**
 * Recreates database `khazad_eval` on the server of `serverUrl`, a local throwaway one, and commits the
 * eval schema and its security defects, then the seed on one connection since `setseed` holds per
 * session, with HypoPG when the server has it, then runs ANALYZE from a new connection, as on a dev
 * database loaded earlier.
 * Returns the URL of `khazad_eval`. Contract: an existing `khazad_eval` is dropped only when it carries
 * the bench's comment, else a UsageError, so `--url` never drops a database the bench did not create.
 */
export async function loadEvalDatabase(serverUrl: string): Promise<string> {
	const evalUrl = new URL(serverUrl);

	evalUrl.pathname = `/${EVAL_DATABASE}`;

	await assertOwnDatabase(serverUrl);
	await commitSql(serverUrl, `DROP DATABASE IF EXISTS ${EVAL_DATABASE} WITH (FORCE)`);
	await commitSql(serverUrl, `CREATE DATABASE ${EVAL_DATABASE}`);
	await commitSql(serverUrl, `COMMENT ON DATABASE ${EVAL_DATABASE} IS '${EVAL_MARK}'`);

	if (await hasHypopg(evalUrl.href)) await commitSql(evalUrl.href, "CREATE EXTENSION hypopg");

	await commitSql(evalUrl.href, await Bun.file(EVAL_SCHEMA).text());
	await commitSql(evalUrl.href, await Bun.file(EVAL_SECURITY).text());
	await commitSql(evalUrl.href, await Bun.file(EVAL_SEED).text());
	await commitSql(evalUrl.href, "ANALYZE");

	return evalUrl.href;
}

async function assertOwnDatabase(serverUrl: string): Promise<void> {
	const [existing] = await queryRows(
		serverUrl,
		`SELECT shobj_description(oid, 'pg_database') AS mark FROM pg_database WHERE datname = '${EVAL_DATABASE}'`,
	);

	if (!isObject(existing) || existing.mark === EVAL_MARK) return;

	throw new UsageError(
		`database ${EVAL_DATABASE} exists and was not created by bench:run: drop it yourself or pass another --url`,
	);
}

async function hasHypopg(url: string): Promise<boolean> {
	const rows = await queryRows(url, "SELECT 1 FROM pg_available_extensions WHERE name = 'hypopg'");

	return rows.length > 0;
}

async function queryRows(url: string, sql: string): Promise<unknown[]> {
	const client = new SQL({ url, max: 1 });

	try {
		return await client.unsafe(sql);
	} finally {
		await client.close();
	}
}
