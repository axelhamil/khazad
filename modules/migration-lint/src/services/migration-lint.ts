import type { CommandResult } from "@packages/contract/outputs";
import { type MigrationFinding, reviewMigrations } from "../domain/migration-review.ts";
import { readMigrations } from "../infrastructure/migration-files.ts";

export type MigrationsLint = CommandResult<"migrations">;

export interface MigrationsLintInput {
	dir: string;
	cwd: string;
	pgVersion: number;
}

export function lintMigrations({ dir, cwd, pgVersion }: MigrationsLintInput): MigrationsLint {
	const review = reviewMigrations(readMigrations(dir, cwd), pgVersion);

	return { dir, pgVersion, migrations: review.migrations, findings: review.findings.map(contractFinding) };
}

function contractFinding(finding: MigrationFinding): MigrationsLint["findings"][number] {
	return {
		rule: finding.rule,
		node: finding.kind,
		path: "",
		costMs: 0,
		buffers: 0,
		numbers: {},
		hint: finding.hint,
		location: { file: finding.file, line: finding.line },
	};
}
