import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { write } from "bun";
import { findLeaks, hashTerm } from "./check-leaks.ts";

// Seeded leaks are assembled at runtime so this file passes check:leaks itself.
const homePath = ["", "home", "alice", "work", "repo"].join("/");
const macPath = ["", "Users", "Alice", "repo"].join("/");
const githubToken = `gh${"p_"}${"a1B2".repeat(9)}`;
const privateKey = `-----BEGIN RSA ${"PRIVATE"} KEY-----`;
const privateName = "acmecorp";
const dotfiles = ["~", ".dotfiles", "agents"].join("/");

const FIXTURE: Record<string, string> = {
	"clean.md":
		"Agents install in ~/.claude/agents, CI runs in /home/runner/work, see https://example.com/home/docs/page.\n",
	"docs/path.md": `intro\nrun from ${homePath}\n`,
	"docs/mac.md": `see ${macPath}\n`,
	"docs/dotfiles.md": `stow from ${dotfiles}\n`,
	"src/token.ts": `const token = "${githubToken}";\n`,
	"src/key.pem": `${privateKey}\nabc\n`,
	"docs/client.md": "Built for the AcmeCorp team.\n",
	"docs/inside-word.md": "acmecorporate is another word\n",
	".env": "PASSWORD=x\n",
	"apps/web/.env.local": "X=1\n",
	".env.example": "PASSWORD=\n",
	"image.png": "\u0000\u0001binary acmecorp",
};

let root = "";

beforeAll(async () => {
	root = await mkdtemp(join(tmpdir(), "khazad-leaks-"));
	await Promise.all(Object.entries(FIXTURE).map(([path, content]) => write(join(root, path), content)));
});

afterAll(async () => {
	await rm(root, { recursive: true, force: true });
});

describe("check-leaks", () => {
	test("reports each seeded leak with its file, line and kind, and nothing else", () => {
		const leaks = findLeaks(root, Object.keys(FIXTURE), new Set([hashTerm(privateName)]));

		expect(leaks).toEqual([
			{ file: ".env", line: 0, kind: "env-file", rule: "tracked .env file" },
			{ file: "apps/web/.env.local", line: 0, kind: "env-file", rule: "tracked .env file" },
			{ file: "docs/client.md", line: 1, kind: "private-name", rule: "hashed private term" },
			{ file: "docs/dotfiles.md", line: 1, kind: "personal-path", rule: "dotfiles directory" },
			{ file: "docs/mac.md", line: 1, kind: "personal-path", rule: "macOS home directory" },
			{ file: "docs/path.md", line: 2, kind: "personal-path", rule: "Linux home directory" },
			{ file: "src/key.pem", line: 1, kind: "secret", rule: "private key block" },
			{ file: "src/token.ts", line: 1, kind: "secret", rule: "GitHub token" },
		]);
	});

	test("passes a tree without leaks", () => {
		expect(findLeaks(root, ["clean.md", ".env.example"], new Set([hashTerm(privateName)]))).toEqual([]);
	});

	test("hashes a term case-insensitively, so the list never holds it in clear", () => {
		expect(hashTerm("AcmeCorp")).toBe(hashTerm("acmecorp"));
		expect(hashTerm("acmecorp")).toMatch(/^[0-9a-f]{64}$/);
	});
});
