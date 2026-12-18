import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { RULE_IDS } from "@packages/contract/rule-ids";
import { spawnSync } from "bun";
import { failOnProblems } from "../checks/fail-on-problems.ts";
import { buildSite } from "./build-site.ts";

const ROOT = join(import.meta.dir, "..", "..");
const OUT = join(import.meta.dir, "dist");

function cliHelp(): string {
	const result = spawnSync(["bun", join(ROOT, "apps", "cli", "src", "main.ts"), "--help"], { cwd: ROOT });

	if (!result.success) throw new Error(`khazad --help failed: ${result.stderr.toString()}`);

	return result.stdout.toString();
}

if (import.meta.main) {
	const { files, problems } = buildSite(ROOT, cliHelp(), RULE_IDS);

	failOnProblems("docs:build", problems, "problems, nothing written");
	rmSync(OUT, { recursive: true, force: true });

	for (const [path, content] of files) {
		mkdirSync(dirname(join(OUT, path)), { recursive: true });
		writeFileSync(join(OUT, path), content);
	}

	process.stdout.write(`docs:build: ${files.size} files in infra/site/dist, ${RULE_IDS.length} rule pages\n`);
}
