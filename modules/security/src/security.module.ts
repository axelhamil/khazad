import type { Command } from "@packages/kit/command";
import type { RepoPackages } from "./application/ports/repo-packages.port.ts";
import { createSecurityCommand } from "./commands/security.ts";

/** Ports the security module needs from the app. */
export interface SecurityDeps {
	packages: RepoPackages;
}

/** The security command (code rules and drizzle-orm CVEs, no database), in help order. */
export function createSecurityCommands(deps: SecurityDeps): Command<unknown>[] {
	return [createSecurityCommand(deps.packages)];
}
