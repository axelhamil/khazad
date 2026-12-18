import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { CryptoHasher } from "bun";
import { trackedFiles } from "./tracked-files.ts";

/** What a leak exposes: a personal path, a hashed private name, a secret or a tracked `.env` file. */
export type LeakKind = "personal-path" | "private-name" | "secret" | "env-file";

/** One leak: where it is (`line` 0 for a whole file) and which rule caught it, never the leaked text. */
export interface Leak {
	file: string;
	line: number;
	kind: LeakKind;
	rule: string;
}

interface Pattern {
	kind: Exclude<LeakKind, "private-name" | "env-file">;
	rule: string;
	regex: RegExp;
}

const PLACEHOLDER_USERS = "(?!(?:user|runner|me|you)[/\\\\])";
const PATH_START = "(?<![\\w.-])";

const PATTERNS: readonly Pattern[] = [
	{
		kind: "personal-path",
		rule: "Linux home directory",
		regex: new RegExp(`${PATH_START}/home/${PLACEHOLDER_USERS}[\\w.-]+/`),
	},
	{
		kind: "personal-path",
		rule: "macOS home directory",
		regex: new RegExp(`${PATH_START}/Users/${PLACEHOLDER_USERS}[\\w.-]+/`),
	},
	{
		kind: "personal-path",
		rule: "Windows home directory",
		regex: new RegExp(`[A-Za-z]:\\\\Users\\\\${PLACEHOLDER_USERS}[\\w.-]+\\\\`),
	},
	{ kind: "personal-path", rule: "dotfiles directory", regex: /~\/\.dotfiles\b/ },
	{ kind: "personal-path", rule: "personal agents directory", regex: /~\/\.agents\// },
	{ kind: "secret", rule: "private key block", regex: /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/ },
	{ kind: "secret", rule: "AWS access key", regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
	{ kind: "secret", rule: "GitHub token", regex: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_\w{60,})/ },
	{ kind: "secret", rule: "Anthropic API key", regex: /\bsk-ant-[\w-]{20,}/ },
	{ kind: "secret", rule: "OpenAI API key", regex: /\bsk-(?:proj-)?[A-Za-z0-9]{20}T3BlbkFJ[A-Za-z0-9]{20}/ },
	{ kind: "secret", rule: "Slack token", regex: /\bxox[abposr]-[A-Za-z0-9-]{10,}/ },
	{ kind: "secret", rule: "Stripe live key", regex: /\b[rs]k_live_[A-Za-z0-9]{16,}/ },
	{ kind: "secret", rule: "npm token", regex: /\bnpm_[A-Za-z0-9]{36}\b/ },
	{ kind: "secret", rule: "Google API key", regex: /\bAIza[\w-]{35}\b/ },
];

const ENV_FILE = /^\.env(?:\..+)?$/;
const ENV_TEMPLATE = ".env.example";
const WORD = /[\p{L}\p{N}]+/gu;
const HASH_SALT = "khazad-leaks:";

/**
 * Salted SHA-256 of a lowercased term, as stored in `infra/checks/leaks.sha256`: the list of
 * private names (clients, employers, people) is committed without holding them in clear.
 * A short known name can still be confirmed by hashing a guess.
 */
export function hashTerm(term: string): string {
	return new CryptoHasher("sha256").update(`${HASH_SALT}${term.toLowerCase()}`).digest("hex");
}

function isEnvFile(path: string): boolean {
	const name = basename(path);

	return ENV_FILE.test(name) && name !== ENV_TEMPLATE;
}

function isBinary(content: string): boolean {
	return content.includes("\u0000");
}

function leaksInLine(
	file: string,
	line: number,
	text: string,
	hashOf: (word: string) => string,
	hashes: ReadonlySet<string>,
): Leak[] {
	const patternLeaks = PATTERNS.filter(({ regex }) => regex.test(text)).map(({ kind, rule }) => ({
		file,
		line,
		kind,
		rule,
	}));
	const hasPrivateName = (text.match(WORD) ?? []).some((word) => hashes.has(hashOf(word)));
	const nameLeak: Leak[] = hasPrivateName ? [{ file, line, kind: "private-name", rule: "hashed private term" }] : [];

	return [...nameLeak, ...patternLeaks];
}

function leaksInFile(
	root: string,
	file: string,
	hashOf: (word: string) => string,
	hashes: ReadonlySet<string>,
): Leak[] {
	if (isEnvFile(file)) return [{ file, line: 0, kind: "env-file", rule: "tracked .env file" }];

	const content = readFileSync(join(root, file), "utf8");

	if (isBinary(content)) return [];

	return content.split("\n").flatMap((text, index) => leaksInLine(file, index + 1, text, hashOf, hashes));
}

/**
 * Leaks in the given files of `root` (paths relative to it): personal paths, private names whose
 * `hashTerm` is in `hashes` (matched as whole words), secret patterns adapted from the gitleaks
 * defaults, and `.env` files other than `.env.example`. Binary files are skipped. Sorted by file
 * (code point order) and line.
 */
export function findLeaks(root: string, files: readonly string[], hashes: ReadonlySet<string>): Leak[] {
	const cache = new Map<string, string>();
	const hashOf = (word: string): string => {
		const key = word.toLowerCase();
		const known = cache.get(key);

		if (known) return known;

		const hash = hashTerm(key);
		cache.set(key, hash);

		return hash;
	};

	return files
		.flatMap((file) => leaksInFile(root, file, hashOf, hashes))
		.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
}

function readHashes(path: string): Set<string> {
	const lines = readFileSync(path, "utf8").split("\n");

	return new Set(lines.map((line) => line.trim()).filter((line) => line !== "" && !line.startsWith("#")));
}

if (import.meta.main) {
	const hashIndex = process.argv.indexOf("--hash");

	if (hashIndex !== -1) {
		const term = process.argv[hashIndex + 1];

		if (!term) {
			process.stderr.write("usage: bun infra/checks/check-leaks.ts --hash <term>\n");
			process.exit(2);
		}

		process.stdout.write(`${hashTerm(term)}\n`);
		process.exit(0);
	}

	const root = join(import.meta.dir, "..", "..");
	const leaks = findLeaks(root, trackedFiles(root), readHashes(join(import.meta.dir, "leaks.sha256")));

	for (const { file, line, kind, rule } of leaks) process.stderr.write(`${file}:${line} ${kind}: ${rule}\n`);

	if (leaks.length > 0) {
		process.stderr.write(`check:leaks: ${leaks.length} leaks in tracked files\n`);
		process.exit(1);
	}

	process.stdout.write("check:leaks: no personal path, private name, secret or .env in tracked files\n");
}
