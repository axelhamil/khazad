import { describeError, UsageError } from "@packages/kit/errors";
import { isObject } from "@packages/kit/values";
import type { Row } from "@packages/pg/connection";
import { assertDisposableServer } from "@packages/pg/server-guard";
import { commitSql } from "@packages/test/helpers";
import { SQL } from "bun";
import { EVAL_SCHEMA, EVAL_SECURITY, EVAL_SEED } from "./defects.ts";

const EVAL_DATABASE = "khazad_eval";
const PLAIN_DATABASE = "khazad_eval_plain";
const EVAL_ROLE = "khazad_eval_app";
const EVAL_MARK = "created by khazad bench:run";

/**
 * Recreates database `khazad_eval` on the server of `serverUrl`, a local throwaway one, and commits the
 * eval schema and its security defects, then the seed on one connection since `setseed` holds per
 * session, with HypoPG when the server has it, then runs ANALYZE from a new connection, as on a dev
 * database loaded earlier. Last, copies it without HypoPG (`withoutHypopgUrl`), the server most users have.
 * Returns the URL of `khazad_eval`. Contract: an existing `khazad_eval` is dropped only when it carries
 * the bench's comment, else a UsageError, so `--url` never drops a database the bench did not create.
 */
export async function loadEvalDatabase(serverUrl: string): Promise<string> {
	const evalUrl = await recreateOwnDatabase(serverUrl, EVAL_DATABASE, EVAL_MARK);

	await commitSql(evalUrl, await Bun.file(EVAL_SCHEMA).text());
	await commitSql(evalUrl, await Bun.file(EVAL_SECURITY).text());
	await commitSql(evalUrl, await Bun.file(EVAL_SEED).text());
	await commitSql(evalUrl, "ANALYZE");
	await copyWithoutHypopg(serverUrl);

	return evalUrl;
}

/** The URL of the copy of the eval database that has no HypoPG, on the same server as `evalUrl`. */
export function withoutHypopgUrl(evalUrl: string): string {
	const url = new URL(evalUrl);

	url.pathname = `/${PLAIN_DATABASE}`;

	return url.href;
}

async function copyWithoutHypopg(serverUrl: string): Promise<void> {
	await assertOwnDatabase(serverUrl, PLAIN_DATABASE, EVAL_MARK);
	await commitSql(serverUrl, `DROP DATABASE IF EXISTS ${PLAIN_DATABASE} WITH (FORCE)`);
	await commitSql(serverUrl, `CREATE DATABASE ${PLAIN_DATABASE} TEMPLATE ${EVAL_DATABASE}`);
	await commitSql(serverUrl, `COMMENT ON DATABASE ${PLAIN_DATABASE} IS '${EVAL_MARK}'`);
	await commitSql(withoutHypopgUrl(serverUrl), "DROP EXTENSION IF EXISTS hypopg");
}

/**
 * Drops database `khazad_eval`, its copy without HypoPG and the cluster level role `khazad_eval_app` the security defects create,
 * so a `--url` server keeps nothing of the bench. Contract: a database is dropped only when it carries
 * the bench's comment (else nothing is dropped, role included); never throws on a role that is still in use
 * elsewhere, it only warns on stderr.
 */
export async function dropEvalDatabase(serverUrl: string): Promise<void> {
	const databases = [EVAL_DATABASE, PLAIN_DATABASE];
	const foreign = await queryRows(
		serverUrl,
		`SELECT 1 FROM pg_database WHERE datname IN ('${databases.join("', '")}') AND shobj_description(oid, 'pg_database') IS DISTINCT FROM '${EVAL_MARK}'`,
	);

	if (foreign.length > 0) return;

	for (const name of databases) await commitSql(serverUrl, `DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);

	try {
		await commitSql(serverUrl, `DROP ROLE IF EXISTS ${EVAL_ROLE}`);
	} catch (error) {
		process.stderr.write(`bench: role ${EVAL_ROLE} kept: ${describeError(error)}\n`);
	}
}

/**
 * Drops and recreates database `name` on the server of `serverUrl`, marks it with the comment `mark` and installs
 * HypoPG when the server has it. Returns its URL. Contract: an existing `name` is dropped only when it carries
 * `mark`, else a UsageError, so a `--url` server never loses a database the bench did not create; a live or
 * managed server is refused first (UnsafeTargetError).
 */
export async function recreateOwnDatabase(serverUrl: string, name: string, mark: string): Promise<string> {
	const url = new URL(serverUrl);

	url.pathname = `/${name}`;

	await assertDisposableServer((sql) => queryRows(serverUrl, sql));
	await assertOwnDatabase(serverUrl, name, mark);
	await commitSql(serverUrl, `DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
	await commitSql(serverUrl, `CREATE DATABASE ${name}`);
	await commitSql(serverUrl, `COMMENT ON DATABASE ${name} IS '${mark}'`);

	if (await hasHypopg(url.href)) await commitSql(url.href, "CREATE EXTENSION hypopg");

	return url.href;
}

async function assertOwnDatabase(serverUrl: string, name: string, mark: string): Promise<void> {
	const [existing] = await queryRows(
		serverUrl,
		`SELECT shobj_description(oid, 'pg_database') AS mark FROM pg_database WHERE datname = '${name}'`,
	);

	if (!isObject(existing) || existing.mark === mark) return;

	throw new UsageError(
		`database ${name} exists and was not created by the bench: drop it yourself or pass another --url`,
	);
}

async function hasHypopg(url: string): Promise<boolean> {
	const rows = await queryRows(url, "SELECT 1 FROM pg_available_extensions WHERE name = 'hypopg'");

	return rows.length > 0;
}

async function queryRows(url: string, sql: string): Promise<Row[]> {
	const client = new SQL({ url, max: 1 });

	try {
		return await client.unsafe(sql);
	} finally {
		await client.close();
	}
}
