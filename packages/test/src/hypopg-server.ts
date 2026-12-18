import { join } from "node:path";
import { checkoutContainer } from "./checkout.ts";

const REPO = join(import.meta.dir, "..", "..", "..");
const IMAGE = "khazad-postgres-hypopg:18";
const READY_ATTEMPTS = 120;

/** A throwaway PostgreSQL 18 + HypoPG server: its admin URL and how to remove it. */
export interface HypopgServer {
	url: string;
	stop(): void;
}

/**
 * Recreates container `name` (suffixed with the checkout id) from the compose `pg18` image (PostgreSQL 18 + HypoPG, built when
 * missing), on tmpfs and a random loopback port, and waits until it accepts TCP connections.
 */
export function startHypopgContainer(base: string): HypopgServer {
	const name = checkoutContainer(base);

	ensureImage();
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
		"POSTGRES_DB=khazad",
		"-p",
		"127.0.0.1::5432",
		IMAGE,
		"-c",
		"shared_preload_libraries=pg_stat_statements",
		"-c",
		"fsync=off",
	]).orThrow(`could not start container ${name}`);

	const stop = () => docker(["rm", "-f", name]);

	try {
		return { url: readyUrl(name), stop };
	} catch (error) {
		stop();

		throw error;
	}
}

function ensureImage(): void {
	if (docker(["image", "inspect", IMAGE]).ok) return;

	const build = Bun.spawnSync(["docker", "compose", "build", "pg18"], {
		cwd: REPO,
		stdout: "inherit",
		stderr: "inherit",
	});

	if (build.exitCode !== 0) throw new Error(`docker compose build pg18 failed: no ${IMAGE} image`);
}

function readyUrl(name: string): string {
	waitReady(name);

	const port = /:(\d+)/.exec(docker(["port", name, "5432/tcp"]).stdout)?.[1];

	if (!port) throw new Error(`container ${name} publishes no port`);

	return `postgres://postgres:khazad@127.0.0.1:${port}/khazad`;
}

function waitReady(name: string): void {
	for (let attempt = 0; attempt < READY_ATTEMPTS; attempt++) {
		if (docker(["exec", name, "pg_isready", "-q", "-h", "127.0.0.1", "-U", "postgres"]).ok) return;

		Bun.sleepSync(500);
	}

	throw new Error(`container ${name} not ready after ${READY_ATTEMPTS / 2}s`);
}

interface DockerRun {
	ok: boolean;
	stdout: string;
	orThrow(message: string): void;
}

function docker(args: string[]): DockerRun {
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
