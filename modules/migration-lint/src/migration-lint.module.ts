import type { Command } from "@packages/kit/command";
import type { Session } from "@packages/pg/connection";
import { migrationsCommand } from "./commands/migrations-lint.ts";

/** The `migrations lint` command. It reads drizzle-kit SQL files and opens no session: no port. */
export function createMigrationLintCommands(): Command<Session>[] {
	return [migrationsCommand];
}
