import { existsSync } from "node:fs";
import { join } from "node:path";
import { HARNESSES, type Harness } from "@packages/agents/generate";
import { defaultAgentsDir, type InstallMode, installAdapters } from "@packages/agents/install";
import type { CommandResult } from "@packages/contract/outputs";
import { type Command, flagOption, stringOption } from "@packages/kit/command";
import { UsageError } from "@packages/kit/errors";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..", "..");
const GENERATED_DIR = join(REPO_ROOT, "tools", "agents", "generated");

/**
 * `khazad agents install`: puts the generated agent adapters of one harness in its agents directory.
 * Never opens a database session. Links to the checkout by default, copies with `--copy` or outside a checkout.
 */
export const agentsInstallCommand: Command<unknown> = {
	name: "agents",
	usage: `agents install --harness ${HARNESSES.join("|")} [--dir D] [--copy] [--force]`,
	summary: "install the sql-optimizer agent adapters for Claude Code, OpenCode or Codex",
	options: {
		harness: { type: "string" },
		dir: { type: "string" },
		copy: { type: "boolean" },
		force: { type: "boolean" },
	},
	help: [
		"  --dir D      target directory (default ~/.claude/agents, ~/.config/opencode/agents, ~/.codex/agents)",
		"  --copy       copy the files instead of linking them to tools/agents/generated (default outside a checkout)",
		"  --force      replace a file khazad did not write; without it such a file is skipped and reported",
		"  no database: nothing is measured or opened",
	].join("\n"),
	run: async ({ values, positionals }) => {
		if (positionals[0] !== "install") throw new UsageError(`usage: khazad ${agentsInstallCommand.usage}`);

		const harness = parseHarness(stringOption(values, "harness"));
		const dir = stringOption(values, "dir") ?? defaultAgentsDir(harness);
		const mode: InstallMode = flagOption(values, "copy") || !isCheckout() ? "copy" : "symlink";
		const report = installAdapters({
			harness,
			dir,
			mode,
			force: flagOption(values, "force"),
			sourceDir: GENERATED_DIR,
		});

		const lines = [
			...report.written.map((path) => `${mode === "copy" ? "copied" : "linked"} ${path}`),
			...report.skipped.map(({ path, reason }) => `skipped ${path}: ${reason}`),
		];

		return { text: lines.join("\n"), json: { harness, dir, mode, ...report } satisfies CommandResult<"agents"> };
	},
};

function parseHarness(value: string | undefined): Harness {
	const harness = HARNESSES.find((candidate) => candidate === value);

	if (!harness) throw new UsageError(`--harness must be one of ${HARNESSES.join(", ")}`);

	return harness;
}

function isCheckout(): boolean {
	return existsSync(join(REPO_ROOT, ".git")) && existsSync(GENERATED_DIR);
}
