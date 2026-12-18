import type { Command } from "@packages/kit/command";
import type { Session } from "@packages/pg/connection";
import type { CatalogSecurity } from "./application/ports/catalog-security.port.ts";
import type { MigrationSecurity } from "./application/ports/migration-security.port.ts";
import { createSecurityCommand } from "./commands/security.ts";

/** Ports the security module needs from the app: the migration lint and the catalog audit. */
export interface SecurityDeps {
	migrations: MigrationSecurity;
	catalog: CatalogSecurity;
}

/** The security command (code, migrations, catalog and drizzle-orm CVEs in one report), in help order. */
export function createSecurityCommands(deps: SecurityDeps): Command<Session>[] {
	return [createSecurityCommand(deps)];
}
