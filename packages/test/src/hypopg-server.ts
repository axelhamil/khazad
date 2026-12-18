import { join } from "node:path";
import { docker, type PgServer, startContainer } from "./container.ts";

const REPO = join(import.meta.dir, "..", "..", "..");
const IMAGE = "khazad-postgres-hypopg:18";

/** A throwaway PostgreSQL 18 + HypoPG server: its admin URL and how to remove it. */
export type HypopgServer = PgServer;

/**
 * Recreates container `name` (suffixed with the checkout id) from the compose `pg18` image (PostgreSQL 18 + HypoPG, built when
 * missing), on tmpfs and a random loopback port, and waits until it accepts TCP connections.
 */
export function startHypopgContainer(base: string): HypopgServer {
	ensureImage();

	return startContainer({ base, image: IMAGE, database: "khazad" });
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
