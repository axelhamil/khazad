import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UnsafeTargetError } from "@packages/kit/errors";
import { checkoutContainer } from "@packages/test/checkout";
import { CONTAINER_STOP_TIMEOUT, docker, type PgServer, startContainer } from "@packages/test/container";
import { commitSql, FIXTURES } from "@packages/test/helpers";
import { loadEvalDatabase } from "../../../../bench/eval-database.ts";
import { runCommand } from "../main.ts";
import {
	adviseIndexCommand,
	autopilotCommand,
	compareCommand,
	drizzleCommand,
	explainCommand,
	investigateCommand,
	prismaCommand,
	verifyCommand,
} from "./commands.ts";

const IMAGE = "postgres:18-alpine";
const TIMEOUT = 120_000;
const CONTAINER_TIMEOUT = 300_000;
const STANDBY = checkoutContainer("khazad-test-guard-standby");
const PRIMARY = "khazad-test-guard-primary";
const SNIPPETS = join(FIXTURES, "snippets");
const SETUP = ["--setup", join(FIXTURES, "seed-users.sql")];
const PROBE = ["-e", "SELECT 1", "--runs", "1"];

let server: PgServer | undefined;
let url = "";

beforeAll(() => {
	server = startContainer({ base: PRIMARY, image: IMAGE, database: "khazad", settings: ["wal_level=logical"] });
	url = server.url;
}, CONTAINER_TIMEOUT);

afterAll(() => {
	docker(["rm", "-f", STANDBY]);
	server?.stop();
}, CONTAINER_STOP_TIMEOUT);

const explain = (target: string) => runCommand(explainCommand, ["--url", target, ...PROBE], FIXTURES);

async function during(setup: string[], undo: string[], work: () => Promise<void>): Promise<void> {
	try {
		for (const statement of setup) await commitSql(url, statement);

		await work();
	} finally {
		for (const statement of undo) await commitSql(url, statement);
	}
}

const RDS = ["CREATE ROLE rdsadmin", "CREATE DATABASE rdsadmin"];
const DROP_RDS = ["DROP DATABASE IF EXISTS rdsadmin", "DROP ROLE IF EXISTS rdsadmin"];

describe("a server that shows it is managed is refused, whatever its URL", () => {
	const managed: [string, string[], string[], RegExp][] = [
		["Amazon RDS and Aurora", RDS, DROP_RDS, /Amazon RDS/],
		["Google Cloud SQL", ["CREATE ROLE cloudsqladmin SUPERUSER"], ["DROP ROLE cloudsqladmin"], /Cloud SQL/],
		[
			"Azure",
			["CREATE ROLE azure_pg_admin", "CREATE DATABASE azure_maintenance"],
			["DROP DATABASE azure_maintenance", "DROP ROLE azure_pg_admin"],
			/Azure/,
		],
		[
			"Neon",
			["ALTER DATABASE khazad SET neon.project_id = 'quiet-river-123'"],
			["ALTER DATABASE khazad RESET neon.project_id"],
			/Neon/,
		],
	];

	test.each(managed)(
		"%s",
		async (_, setup, undo, sign) => {
			await during(setup, undo, async () => {
				await expect(explain(url)).rejects.toBeInstanceOf(UnsafeTargetError);
				await expect(explain(url)).rejects.toThrow(sign);
				await expect(explain(url)).rejects.toThrow(/anonymized dump .* khazad seed/);
			});
			await expect(explain(url)).resolves.toBeDefined();
		},
		TIMEOUT,
	);

	test(
		"a role without any right reads the markers too",
		async () => {
			const limited = new URL(url);

			limited.username = "limited";

			await during(
				[...RDS, "CREATE ROLE limited LOGIN PASSWORD 'khazad'"],
				[...DROP_RDS, "DROP ROLE limited"],
				async () => {
					await expect(explain(limited.href)).rejects.toThrow(/Amazon RDS/);
				},
			);
		},
		TIMEOUT,
	);

	test(
		"every command that connects is refused before it runs anything of the user",
		async () => {
			const stateDir = join(mkdtempSync(join(tmpdir(), "khazad-guard-")), "state");
			const sql = ["-e", "INSERT INTO users (email) VALUES ('a')", "--write"];
			const runs: [Parameters<typeof runCommand>[0], string[]][] = [
				[explainCommand, [...sql, ...SETUP, "--analyze", "users"]],
				[compareCommand, [...sql, "--index", "CREATE INDEX ON users (city)"]],
				[verifyCommand, [...sql, "--index", "CREATE INDEX ON users (city)"]],
				[investigateCommand, sql],
				[adviseIndexCommand, sql],
				[autopilotCommand, ["--agent", "none", "--state-dir", stateDir]],
				[
					drizzleCommand,
					[join(SNIPPETS, "run-writes.ts"), "--repo", join(FIXTURES, "drizzle-app"), "--run", "--write", ...SETUP],
				],
				[
					prismaCommand,
					[join(SNIPPETS, "prisma-run-writes.ts"), "--repo", join(FIXTURES, "prisma-app"), "--run", "--write"],
				],
			];

			await during(RDS, DROP_RDS, async () => {
				for (const [command, args] of runs)
					await expect(runCommand(command, [...args, "--url", url], FIXTURES)).rejects.toBeInstanceOf(
						UnsafeTargetError,
					);

				await expect(loadEvalDatabase(url)).rejects.toBeInstanceOf(UnsafeTargetError);
			});
			expect(existsSync(join(stateDir, "agent"))).toBe(false);
		},
		TIMEOUT,
	);
});

describe("a replicated server is refused on both sides", () => {
	test(
		"the standby is in recovery, its primary has a physical replica attached",
		async () => {
			const primary = checkoutContainer(PRIMARY);
			const address = docker([
				"inspect",
				"-f",
				"{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}",
				primary,
			]).stdout.trim();

			docker(["exec", primary, "sh", "-c", 'echo "host replication all all trust" >> "$PGDATA/pg_hba.conf"']).orThrow(
				"pg_hba",
			);
			await commitSql(url, "SELECT pg_reload_conf()");
			docker([
				...["run", "-d", "--name", STANDBY, "--user", "postgres", "-p", "127.0.0.1::5432", "--entrypoint", "sh", IMAGE],
				"-c",
				`pg_basebackup -h ${address} -U postgres -D /tmp/standby -R -c fast && chmod 700 /tmp/standby && exec postgres -D /tmp/standby`,
			]).orThrow("standby");
			await attached();

			const port = /:(\d+)/.exec(docker(["port", STANDBY, "5432/tcp"]).stdout)?.[1];
			const standby = new URL(url);

			standby.port = port ?? "";

			await expect(explain(standby.href)).rejects.toThrow(/standby in recovery/);
			await expect(explain(url)).rejects.toThrow(/physical replica is attached/);

			docker(["rm", "-f", STANDBY]);
			await detached();
			await expect(explain(url)).resolves.toBeDefined();
		},
		TIMEOUT,
	);

	const attached = () => replicationRows(1, "streaming");
	const detached = () => replicationRows(0, "streaming");

	async function replicationRows(expected: number, state: string): Promise<void> {
		const primary = checkoutContainer(PRIMARY);
		const count = ["-tAc", `SELECT count(*) FROM pg_stat_replication WHERE state = '${state}'`];

		for (let attempt = 0; attempt < 120; attempt++) {
			const { stdout } = docker(["exec", primary, "psql", "-U", "postgres", "-d", "khazad", ...count]);

			if (stdout.trim() === String(expected)) return;

			await Bun.sleep(250);
		}

		throw new Error(`${docker(["logs", "--tail", "20", STANDBY]).stdout}: expected ${expected} replicas`);
	}
});

describe("a local stack keeps working", () => {
	const local: [string, string[], string[]][] = [
		["plain Docker or compose", [], []],
		[
			"a local Supabase: its roles and publications",
			["CREATE ROLE supabase_admin SUPERUSER", "CREATE ROLE authenticator", "CREATE PUBLICATION supabase_realtime"],
			["DROP PUBLICATION supabase_realtime", "DROP ROLE supabase_admin", "DROP ROLE authenticator"],
		],
		[
			"roles recreated to restore the dump of a managed server",
			["CREATE ROLE rdsadmin", "CREATE ROLE rds_superuser", "CREATE ROLE cloudsqladmin", "CREATE ROLE azure_pg_admin"],
			["DROP ROLE rdsadmin", "DROP ROLE rds_superuser", "DROP ROLE cloudsqladmin", "DROP ROLE azure_pg_admin"],
		],
	];

	test.each(local)(
		"%s",
		async (_, setup, undo) => {
			await during(setup, undo, async () => {
				await expect(explain(url)).resolves.toBeDefined();
			});
		},
		TIMEOUT,
	);

	test(
		"a logical replication client, such as Supabase Realtime, is no replica",
		async () => {
			const primary = checkoutContainer(PRIMARY);
			const slot = ["-U", "postgres", "-d", "khazad", "--slot", "realtime"];
			const active = "SELECT 1 / count(*) FROM pg_replication_slots WHERE active";

			docker(["exec", primary, "pg_recvlogical", ...slot, "--create-slot", "-P", "test_decoding"]).orThrow("slot");
			docker(["exec", "-d", primary, "pg_recvlogical", ...slot, "--start", "-f", "/dev/null"]).orThrow("client");

			for (let attempt = 0; attempt < 40; attempt++) {
				if (docker(["exec", primary, "psql", "-U", "postgres", "-d", "khazad", "-c", active]).ok) break;

				await Bun.sleep(250);
			}

			await commitSql(url, active);
			await expect(explain(url)).resolves.toBeDefined();
		},
		TIMEOUT,
	);
});
