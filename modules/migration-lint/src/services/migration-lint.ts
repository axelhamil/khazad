import type { CommandResult } from "@packages/contract/outputs";
import { withFingerprints } from "@packages/kit/fingerprint";
import { planlessFinding } from "@packages/kit/planless-finding";
import { findGitRoot } from "@packages/pg/url";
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

	const findings = withFingerprints(review.findings.map(contractFinding), { root: findGitRoot(cwd) ?? cwd, cwd });

	return { dir, pgVersion, migrations: review.migrations, findings };
}

function contractFinding({ rule, node, hint, file, line }: MigrationFinding): MigrationsLint["findings"][number] {
	return { ...planlessFinding(rule, node, hint), location: { file, line } };
}
