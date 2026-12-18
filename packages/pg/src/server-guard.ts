import { UnsafeTargetError } from "@packages/kit/errors";
import { num } from "@packages/kit/values";
import type { Row } from "./connection.ts";

interface ServerMarker {
	name: string;
	count: string;
	sign: string;
}

const role = (name: string, only = "true") => `(SELECT count(*) FROM pg_roles WHERE rolname = '${name}' AND ${only})`;
const database = (...names: string[]) =>
	`(SELECT count(*) FROM pg_database WHERE datname IN (${names.map((name) => `'${name}'`).join(", ")}))`;
const NEON_SETTINGS = ["neon.project_id", "neon.branch_id", "neon.endpoint_id"];

const MARKERS: readonly ServerMarker[] = [
	{
		name: "recovery",
		count: "pg_is_in_recovery()::int",
		sign: "it is a standby in recovery, the replica of another server",
	},
	{
		name: "replicas",
		count: `(SELECT count(*) FROM pg_stat_replication r WHERE NOT EXISTS (
		  SELECT 1 FROM pg_replication_slots s WHERE s.slot_type = 'logical' AND s.active_pid = r.pid))`,
		sign: "a physical replica is attached to it",
	},
	{
		name: "rds",
		count: `${role("rdsadmin")} * ${database("rdsadmin")}`,
		sign: "it is Amazon RDS or Aurora (role and database rdsadmin)",
	},
	{
		name: "cloudsql",
		count: role("cloudsqladmin", "rolsuper"),
		sign: "it is Google Cloud SQL (superuser cloudsqladmin)",
	},
	{
		name: "azure",
		count: `${role("azure_pg_admin")} * ${database("azure_sys", "azure_maintenance")}`,
		sign: "it is Azure Database for PostgreSQL (role azure_pg_admin and its databases)",
	},
	{
		name: "neon",
		count: NEON_SETTINGS.map((name) => `(coalesce(current_setting('${name}', true), '') <> '')::int`).join(" + "),
		sign: "it is a Neon compute (neon.* settings)",
	},
];

const MARKERS_SQL = `SELECT ${MARKERS.map(({ name, count }) => `(${count})::float8 AS ${name}`).join(", ")}`;

/**
 * Refuses a server that shows it is live or managed, which a local URL can hide (an SSH tunnel, a cloud proxy):
 * in recovery, with a physical replica attached, or carrying the marker of a provider (Amazon RDS and Aurora,
 * Google Cloud SQL, Azure, Neon). `read` runs one statement on the open connection; any role can read it.
 * A marker that a local stack or a restored dump also carries is not used, so what is not detected (a tunnel to a
 * self-hosted server without replica, AlloyDB, hosted Supabase) is said in `SECURITY.md`.
 * Contract: called on every new connection before any user statement, setup or ANALYZE; throws UnsafeTargetError,
 * with no override.
 */
export async function assertDisposableServer(read: (sql: string) => Promise<Row[]>): Promise<void> {
	const [row] = await read(MARKERS_SQL);
	const signs = MARKERS.filter(({ name }) => row !== undefined && num(row, name) > 0).map(({ sign }) => sign);

	if (signs.length === 0) return;

	throw new UnsafeTargetError(
		`refused: this server looks live or managed, whatever its URL says: ${signs.join("; ")}. khazad runs statements for real, so it only works on a local or disposable database, with no override. Start one (docker run postgres, docker compose up), then restore an anonymized dump into it or fill it with khazad seed.`,
	);
}
