import type { CommandResult } from "@packages/contract/outputs";

type Finding = CommandResult<"migrations">["findings"][number];

interface MigrationSecurityLint {
	files: number;
	findings: Finding[];
}

export interface MigrationSecurity {
	lint(dir: string, cwd: string): MigrationSecurityLint;
}
