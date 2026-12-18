import { join } from "node:path";
import { findDrift, writeGenerated } from "@packages/agents/sync";

const agentsDir = join(import.meta.dir, "..", "..", "tools", "agents");

if (process.argv.includes("--write")) {
	for (const path of writeGenerated(agentsDir)) process.stdout.write(`wrote tools/agents/generated/${path}\n`);

	process.exit(0);
}

const drift = findDrift(agentsDir);

for (const { path, reason } of drift) process.stderr.write(`tools/agents/generated/${path}: ${reason}\n`);

if (drift.length > 0) {
	process.stderr.write(
		`check:agents: ${drift.length} generated adapters out of sync; run bun infra/checks/check-agents.ts --write (and remove stale files)\n`,
	);
	process.exit(1);
}

process.stdout.write("check:agents: generated adapters match tools/agents sources\n");
