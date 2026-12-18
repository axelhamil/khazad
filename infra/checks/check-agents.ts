import { join } from "node:path";
import { findDrift, generateAll, writeGenerated } from "@packages/agents/sync";
import { budgetProblems } from "@packages/agents/token-budget";

const agentsDir = join(import.meta.dir, "..", "..", "tools", "agents");

if (process.argv.includes("--write")) {
	for (const path of writeGenerated(agentsDir)) process.stdout.write(`wrote tools/agents/generated/${path}\n`);

	process.exit(0);
}

const drift = findDrift(agentsDir);

for (const { path, reason } of drift) process.stderr.write(`tools/agents/generated/${path}: ${reason}\n`);

const oversized = budgetProblems(generateAll(agentsDir));

for (const problem of oversized) process.stderr.write(`${problem}\n`);

if (drift.length > 0) {
	process.stderr.write(
		`check:agents: ${drift.length} generated adapters out of sync; run bun infra/checks/check-agents.ts --write (and remove stale files)\n`,
	);
}

if (oversized.length > 0) {
	process.stderr.write(`check:agents: ${oversized.length} generated files over the token budget; shorten the prompt\n`);
}

if (drift.length > 0 || oversized.length > 0) process.exit(1);

process.stdout.write("check:agents: generated adapters match tools/agents sources and fit the token budget\n");
