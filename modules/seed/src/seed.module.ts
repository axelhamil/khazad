import type { Command } from "@packages/kit/command";
import type { Session } from "@packages/pg/connection";
import { seedCommand } from "./commands/seed.ts";

/** The seed command, in help order. It reads a snapshot file or `pg_stats` through `@packages/pg`: no port. */
export function createSeedCommands(): Command<Session>[] {
	return [seedCommand];
}
