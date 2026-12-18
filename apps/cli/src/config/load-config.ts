import { existsSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { CONFIG_FILE, type KhazadConfig, parseConfig } from "@packages/contract/config";
import { KhazadError } from "@packages/kit/errors";
import { isObject } from "@packages/kit/values";
import { assertLocalDatabase } from "@packages/pg/guard";
import { findGitRoot } from "@packages/pg/url";
import { parseFailOn } from "../exit.ts";
import { ConfigError } from "./config-error.ts";

/** A config read from disk: where it came from and its validated content. */
export interface LoadedConfig {
	path: string;
	config: KhazadConfig;
}

/**
 * Loads the project config: `--config` (relative to `cwd`), else `khazad.config.ts` at the git root
 * (or `cwd` outside a repository). The file is TypeScript run with your own credentials, like a
 * `--run` snippet; it is validated by `ConfigSchema` (unknown keys refused) and a literal URL must pass
 * the local-only guard. Contract: undefined when no file is found and `--config` is not given; throws
 * a ConfigError (usage, exit 2) with a typed code otherwise.
 */
export async function loadConfig(cwd: string, flagPath: string | undefined): Promise<LoadedConfig | undefined> {
	const path = flagPath ? resolve(cwd, flagPath) : join(findGitRoot(cwd) ?? cwd, CONFIG_FILE);

	if (!existsSync(path)) {
		if (flagPath) throw new ConfigError("config_not_found", `no config file at ${path}.`);

		return undefined;
	}

	const config = validate(await importDefault(path), relative(cwd, path) || path);

	assertDatabase(config);
	assertFailOn(config);

	return { path, config };
}

async function importDefault(path: string): Promise<unknown> {
	try {
		const loaded: unknown = await import(pathToFileURL(path).href);

		return isObject(loaded) ? loaded.default : undefined;
	} catch (error) {
		throw new ConfigError("config_unreadable", `${path} could not be loaded: ${String(error)}`);
	}
}

function validate(value: unknown, name: string): KhazadConfig {
	const parsed = parseConfig(value);

	if (parsed.ok) return parsed.config;

	throw new ConfigError(
		parsed.unknownKey ? "config_unknown_key" : "config_invalid",
		`${name} is not a valid khazad config (schemaVersion 1; export default an object):\n  ${parsed.problems.join("\n  ")}`,
	);
}

function assertDatabase(config: KhazadConfig): void {
	const database = config.database;

	if (!database || !("url" in database)) return;

	try {
		assertLocalDatabase(database.url);
	} catch (error) {
		if (!(error instanceof KhazadError)) throw error;

		throw new ConfigError("config_url_not_local", `database.url is refused: ${error.message}`);
	}
}

function assertFailOn(config: KhazadConfig): void {
	if (config.failOn === undefined) return;

	try {
		parseFailOn(config.failOn, () => []);
	} catch (error) {
		if (!(error instanceof KhazadError)) throw error;

		throw new ConfigError("config_invalid", `failOn: ${error.message}`);
	}
}
