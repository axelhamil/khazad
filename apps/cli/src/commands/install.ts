import { existsSync } from "node:fs";
import { join } from "node:path";
import { HARNESSES, type Harness } from "@packages/agents/generate";
import {
	defaultAgentsDir,
	defaultCommandsDir,
	type InstallMode,
	installAdapters,
	type UninstallOptions,
	uninstallAdapters,
} from "@packages/agents/install";
import { parseOpencodeModel } from "@packages/agents/opencode-plugin";
import type { CommandResult } from "@packages/contract/outputs";
import { type Command, type CommandContext, flagOption, stringOption } from "@packages/kit/command";
import { UsageError } from "@packages/kit/errors";
import type { Ui } from "@packages/tui/ui";
import { PACKAGE_ROOT } from "../package-root.ts";

const GENERATED_DIR = join(PACKAGE_ROOT, "tools", "agents", "generated");
const GENERATED_COMMANDS_DIR = join(GENERATED_DIR, "commands");

const HARNESS_LIST = HARNESSES.join("|");

const SHARED: Pick<Command<unknown>, "summary" | "options" | "help"> = {
	summary:
		"install the sql-optimizer and sql-verifier agents and the /khazad-* commands for Claude Code, OpenCode or Codex",
	options: {
		harness: { type: "string" },
		dir: { type: "string" },
		"commands-dir": { type: "string" },
		model: { type: "string" },
		copy: { type: "boolean" },
		force: { type: "boolean" },
		uninstall: { type: "boolean" },
	},
	help: [
		"  --dir D           agents directory (default ~/.claude/agents, ~/.config/opencode/agents, ~/.codex/agents);",
		"                    also the commands directory when --commands-dir is not given",
		"  --commands-dir C  commands directory (default ~/.claude/commands, ~/.config/opencode/commands, and for Codex",
		"                    skills in $HOME/.agents/skills): /khazad-audit, /khazad-pr, /khazad-security, /khazad-slow, /khazad-autopilot",
		"                    ($khazad-audit... on Codex)",
		"  --model M         OpenCode only: provider/model[#variant] written in the agents, which are then copied; without it",
		"                    they run on the model of the session that calls them; pass it again on a reinstall",
		"  --copy            copy the files instead of linking them to tools/agents/generated (default outside a checkout)",
		"  --force           replace a file khazad did not write; without it such a file is skipped and reported",
		"  --uninstall       remove the files khazad installed there (links and generated copies, never yours), to switch",
		"                    to the Claude Code or OpenCode plugin",
		"  no database: nothing is measured or opened",
	].join("\n"),
};

/**
 * `khazad install`: puts the generated agents (sql-optimizer, sql-verifier) and the slash commands of one harness
 * in its directories. Never opens a database session. Links to the checkout by default, copies
 * with `--copy` or outside a checkout.
 */
export const installCommand: Command<unknown> = {
	name: "install",
	usage: `install --harness ${HARNESS_LIST} [--dir D] [--commands-dir C] [--model M] [--copy] [--force] [--uninstall]`,
	...SHARED,
	run: runInstall,
};

/** `khazad agents install`: the former name of `khazad install`, kept as an alias with the same behavior. */
export const agentsInstallCommand: Command<unknown> = {
	name: "agents",
	usage: `agents install --harness ${HARNESS_LIST} [--dir D] [--commands-dir C] [--model M] [--copy] [--force] [--uninstall]`,
	...SHARED,
	summary: "alias of install",
	run: async (context) => {
		if (context.positionals[0] !== "install") throw new UsageError(`usage: khazad ${agentsInstallCommand.usage}`);

		return runInstall(context);
	},
};

async function runInstall({ values, ui }: CommandContext<unknown>) {
	const harness = parseHarness(stringOption(values, "harness"));
	const dir = stringOption(values, "dir") ?? defaultAgentsDir(harness);
	const commandsDir =
		stringOption(values, "commands-dir") ?? stringOption(values, "dir") ?? defaultCommandsDir(harness);
	const model = parseModel(stringOption(values, "model"), harness);
	const mode: InstallMode = flagOption(values, "copy") || !isCheckout() ? "copy" : "symlink";
	const force = flagOption(values, "force");
	const apply = (target: UninstallOptions & { mode: InstallMode; model?: string }): FilesReport =>
		flagOption(values, "uninstall")
			? { written: [], ...uninstallAdapters(target) }
			: installAdapters({ ...target, force });
	const agentsMode = model ? "copy" : mode;
	const agents = apply({ harness, dir, sourceDir: GENERATED_DIR, mode: agentsMode, model });
	const commands = apply({ harness, mode, dir: commandsDir, sourceDir: GENERATED_COMMANDS_DIR });

	return {
		text: [...describe(agents, agentsMode, ui), ...describe(commands, mode, ui)].join("\n") || "nothing to remove",
		json: {
			harness,
			dir,
			mode: agentsMode,
			...agents,
			commands: { dir: commandsDir, ...commands },
		} satisfies CommandResult<"install">,
	};
}

interface FilesReport {
	written: string[];
	removed?: string[];
	skipped: { path: string; reason: string }[];
}

function describe(report: FilesReport, mode: InstallMode, ui: Ui): string[] {
	return [
		...report.written.map((path) => `${ui.tone(mode === "copy" ? "copied" : "linked", "good")} ${path}`),
		...(report.removed ?? []).map((path) => `${ui.tone("removed", "good")} ${path}`),
		...report.skipped.map(({ path, reason }) => `${ui.tone("skipped", "warn")} ${path}: ${reason}`),
	];
}

function parseModel(model: string | undefined, harness: Harness): string | undefined {
	if (model === undefined) return undefined;

	if (harness !== "opencode") throw new UsageError("--model applies to --harness opencode only.");

	try {
		parseOpencodeModel(model);
	} catch (error) {
		throw new UsageError(`--${error instanceof Error ? error.message : String(error)}`);
	}

	return model;
}

function parseHarness(value: string | undefined): Harness {
	const harness = HARNESSES.find((candidate) => candidate === value);

	if (!harness) throw new UsageError(`--harness must be one of ${HARNESSES.join(", ")}`);

	return harness;
}

function isCheckout(): boolean {
	return existsSync(join(PACKAGE_ROOT, ".git")) && existsSync(GENERATED_DIR);
}
