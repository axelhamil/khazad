import { assertLocalDatabase } from "@packages/pg/guard";
import type { PgServer } from "@packages/test/container";
import { startHypopgContainer } from "@packages/test/hypopg-server";

/**
 * The server an eval runs on: the one of `--url`, left running, else a fresh PostgreSQL 18 + HypoPG container
 * named `container`. Contract: a `url` that is not local throws the guard's UnsafeTargetError.
 */
export function evalServer(url: string | undefined, container: string): PgServer {
	if (!url) return startHypopgContainer(container);

	assertLocalDatabase(url);

	return { url, stop: () => {} };
}
