import { isSecurityRule } from "@packages/contract/rule-ids";
import { PG_VERSIONS } from "./domain/lock-table.ts";
import { lintMigrations } from "./services/migration-lint.ts";

/**
 * The security findings of `migrations lint` for the `security` command: lock rules are left out,
 * so the PostgreSQL major is the newest of the lock table (security rules do not depend on it).
 */
export const migrationSecurity = {
	lint: (dir: string, cwd: string) => {
		const lint = lintMigrations({ dir, cwd, pgVersion: PG_VERSIONS.newest });

		return { files: lint.migrations.length, findings: lint.findings.filter((finding) => isSecurityRule(finding.rule)) };
	},
};
