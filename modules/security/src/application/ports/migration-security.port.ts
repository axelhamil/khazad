import type { CommandResult } from "@packages/contract/outputs";

type Finding = CommandResult<"migrations">["findings"][number];

/** The security findings of a drizzle-kit migrations folder and how many files were read. */
export interface MigrationSecurityLint {
	files: number;
	findings: Finding[];
}

/** Lints drizzle-kit migrations for security regressions only, no database. */
export interface MigrationSecurity {
	/** Lints `dir` (relative to `cwd`); a missing or empty folder is a usage error. */
	lint(dir: string, cwd: string): MigrationSecurityLint;
}
