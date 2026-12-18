import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { UsageError } from "@packages/kit/errors";

/** A database URL and where it was found (`--url`, env `DATABASE_URL`, or the file path). */
export interface ResolvedUrl {
	url: string;
	source: string;
}

const ENV_FILES = [".env", ".env.example"];

/**
 * Finds the database URL: `--url`, then env `DATABASE_URL`, then `DATABASE_URL=` in `.env` and
 * `.env.example` of the working directory, walking up to the git root.
 * Contract: throws a UsageError listing the places searched when nothing is found.
 */
export function resolveDatabaseUrl(flagUrl: string | undefined, cwd: string): ResolvedUrl {
	if (flagUrl) return { url: flagUrl, source: "--url" };

	const fromEnv = process.env.DATABASE_URL;

	if (fromEnv) return { url: fromEnv, source: "env DATABASE_URL" };

	const fromFile = findInEnvFiles(cwd);

	if (fromFile) return fromFile;

	throw new UsageError(
		"no database URL: pass --url, set DATABASE_URL, or run from a repo whose .env or .env.example defines DATABASE_URL.",
	);
}

function findInEnvFiles(cwd: string): ResolvedUrl | undefined {
	const stop = findGitRoot(cwd) ?? cwd;

	for (const directory of ancestors(cwd, stop)) {
		for (const name of ENV_FILES) {
			const path = join(directory, name);
			const url = existsSync(path) ? readEnvVariable(readFileSync(path, "utf8"), "DATABASE_URL") : undefined;

			if (url) return { url, source: path };
		}
	}

	return undefined;
}

function ancestors(from: string, stop: string): string[] {
	const list = [from];
	let current = from;

	while (current !== stop && dirname(current) !== current) {
		current = dirname(current);
		list.push(current);
	}

	return list;
}

/**
 * Closest directory holding `.git`, starting at `from` and walking up.
 * Contract: undefined outside a git repository.
 */
export function findGitRoot(from: string): string | undefined {
	let current = from;

	while (true) {
		if (existsSync(join(current, ".git"))) return current;

		const parent = dirname(current);

		if (parent === current) return undefined;

		current = parent;
	}
}

/**
 * Reads one variable from dotenv text, honoring `export`, quotes, inline comments and `${VAR}`
 * references to other variables of the same file or of the environment.
 */
export function readEnvVariable(text: string, name: string): string | undefined {
	const variables = parseDotenv(text);
	const raw = variables.get(name);

	if (!raw) return undefined;

	return raw.replace(/\$\{(\w+)\}/g, (_, key: string) => variables.get(key) ?? process.env[key] ?? "");
}

function parseDotenv(text: string): Map<string, string> {
	const variables = new Map<string, string>();

	for (const line of text.split(/\r?\n/)) {
		const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);

		if (!match?.[1]) continue;

		variables.set(match[1], unquote(match[2] ?? ""));
	}

	return variables;
}

function unquote(value: string): string {
	const trimmed = value.trim();
	const quoted = /^(["'])(.*)\1$/.exec(trimmed);

	if (quoted) return quoted[2] ?? "";

	return trimmed.replace(/\s+#.*$/, "");
}

/**
 * URL with its password replaced by `***`, safe to print.
 */
export function maskUrl(url: string): string {
	try {
		const parsed = new URL(url);

		if (parsed.password) parsed.password = "***";

		return parsed.toString();
	} catch {
		return "<invalid url>";
	}
}
