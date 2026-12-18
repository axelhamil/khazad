import { afterAll, beforeAll } from "bun:test";
import { CONTAINER_STOP_TIMEOUT } from "@packages/test/container";
import { startContainers, stopContainers } from "@packages/test/helpers";

const CONTAINERS_UP_TIMEOUT = 600_000;

/** Recreates the PostgreSQL containers before the tests of the calling file, then runs `ready`; removes them after. */
export function useContainers(ready: () => void | Promise<void>): void {
	beforeAll(async () => {
		startContainers();
		await ready();
	}, CONTAINERS_UP_TIMEOUT);

	afterAll(stopContainers, CONTAINER_STOP_TIMEOUT);
}
