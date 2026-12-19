import { existsSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { CONFIG_FILE } from "@packages/contract/config";
import type { CommandResult } from "@packages/contract/outputs";
import { GITIGNORE_LINES } from "@packages/contract/state";
import { type Command, flagOption, stringOption } from "@packages/kit/command";
import { ConfigError } from "../config/config-error.ts";
import { configSource, scaffoldConfig } from "../config/scaffold-config.ts";

/**
 * `khazad init`: writes `khazad.config.ts` at the git root (or at `--config`) from what the repository
 * holds. Never opens a database session, never overwrites without `--force`.
 */
export const initCommand: Command<unknown> = {
	name: "init",
	usage: "init [--config FILE] [--force]",
	summary: `scaffold ${CONFIG_FILE} from the repo's drizzle config and compose file`,
	options: { force: { type: "boolean" } },
	help: [
		`  writes ${CONFIG_FILE} at the git root: database env DATABASE_URL (never a URL), drizzle repo and schema files`,
		"           (a glob as the files it matches now) read from the closest drizzle.config.*; Postgres images of compose",
		"           files are reported, not written",
		"  --config FILE  write there instead",
		"  --force        replace an existing file; without it init refuses",
		"  prints the .gitignore lines for .khazad/ (state ignored, baseline.json committable); it never edits .gitignore",
		"  no database: nothing is measured or opened",
	].join("\n"),
	run: async ({ values, cwd }) => {
		const scaffold = scaffoldConfig(cwd);
		const configFlag = stringOption(values, "config");
		const path = configFlag ? resolve(cwd, configFlag) : join(scaffold.root, CONFIG_FILE);

		if (existsSync(path) && !flagOption(values, "force"))
			throw new ConfigError("config_exists", `${path} already exists; pass --force to replace it.`);

		writeFileSync(path, configSource(scaffold.config));

		const json = {
			path,
			config: scaffold.config,
			detected: { drizzleConfig: scaffold.drizzleConfig ?? null, postgresImages: scaffold.postgresImages },
			gitignore: [...GITIGNORE_LINES],
		} satisfies CommandResult<"init">;

		return { text: initText(json), json };
	},
};

function initText(result: CommandResult<"init">): string {
	return [
		`wrote ${result.path}`,
		`drizzle config: ${result.detected.drizzleConfig ?? "none found"}`,
		...result.detected.postgresImages.map((image) => `compose image: ${image}`),
		"add to .gitignore (the state is ignored, baseline.json is committable):",
		...result.gitignore.map((line) => `  ${line}`),
	].join("\n");
}
