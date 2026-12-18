import { checkoutContainer } from "./checkout.ts";

const READY_ATTEMPTS = 120;

/**
 * Timeout of an `afterAll` that calls `PgServer.stop`: `docker rm -f` of a running server can take
 * longer than bun's 5 s hook default on a loaded CI runner, which fails the suite after it passed.
 */
export const CONTAINER_STOP_TIMEOUT = 60_000;

/** A throwaway PostgreSQL server in a container: its admin URL and how to remove it. */
export interface PgServer {
	url: string;
	stop(): void;
}

/**
 * What `startContainer` runs: the base container name (suffixed with the checkout id), the image, the database and
 * the server settings a test needs on top (`wal_level=logical`).
 */
export interface ContainerSpec {
	base: string;
	image: string;
	database: string;
	settings?: string[];
}

/**
 * Recreates the container of `spec` on tmpfs and a random loopback port (`fsync=off`,
 * `pg_stat_statements` preloaded) and waits until it accepts TCP connections. Docker pulls a
 * missing public image. Contract: throws, after removing the container, when it never gets ready.
 */
export function startContainer(spec: ContainerSpec): PgServer {
	const name = checkoutContainer(spec.base);

	docker(["rm", "-f", name]);
	docker([
		"run",
		"-d",
		"--name",
		name,
		"--tmpfs",
		"/var/lib/postgresql:rw",
		"-e",
		"POSTGRES_PASSWORD=khazad",
		"-e",
		`POSTGRES_DB=${spec.database}`,
		"-p",
		"127.0.0.1::5432",
		spec.image,
		"-c",
		"shared_preload_libraries=pg_stat_statements",
		"-c",
		"fsync=off",
		...(spec.settings ?? []).flatMap((setting) => ["-c", setting]),
	]).orThrow(`could not start container ${name}`);

	const stop = () => docker(["rm", "-f", name]);

	try {
		return { url: readyUrl(name, spec.database), stop };
	} catch (error) {
		stop();

		throw error;
	}
}

function readyUrl(name: string, database: string): string {
	waitReady(name);

	const port = publishedPort(name);

	if (!port) throw new Error(`container ${name} publishes no port`);

	return `postgres://postgres:khazad@127.0.0.1:${port}/${database}`;
}

/** Loopback port a running container publishes PostgreSQL on, undefined when it is not running. */
export function publishedPort(name: string): string | undefined {
	return /:(\d+)/.exec(docker(["port", name, "5432/tcp"]).stdout)?.[1];
}

/** Waits until the server of a running container accepts TCP connections. Contract: throws after 60 s. */
export function waitReady(name: string): void {
	for (let attempt = 0; attempt < READY_ATTEMPTS; attempt++) {
		if (docker(["exec", name, "pg_isready", "-q", "-h", "127.0.0.1", "-U", "postgres"]).ok) return;

		Bun.sleepSync(500);
	}

	throw new Error(`container ${name} not ready after ${READY_ATTEMPTS / 2}s`);
}

/** Outcome of one docker CLI call: success, stdout, and a throw on failure with stderr. */
export interface DockerRun {
	ok: boolean;
	stdout: string;
	orThrow(message: string): void;
}

/** Runs the docker CLI synchronously. Contract: never throws; `orThrow` does when the call failed. */
export function docker(args: string[]): DockerRun {
	const run = Bun.spawnSync(["docker", ...args]);
	const stderr = run.stderr.toString().trim();

	return {
		ok: run.exitCode === 0,
		stdout: run.stdout.toString(),
		orThrow: (message) => {
			if (run.exitCode !== 0) throw new Error(`${message}: ${stderr}`);
		},
	};
}
