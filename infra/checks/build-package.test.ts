import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "bun";
import { buildPackage } from "./build-package.ts";

const ROOT = resolve(import.meta.dir, "..", "..");

let out = "";
let outside = "";

beforeAll(async () => {
	out = mkdtempSync(join(tmpdir(), "khazad-build-package-"));
	outside = mkdtempSync(join(tmpdir(), "khazad-outside-"));
	await buildPackage(ROOT, out);
});

afterAll(() => {
	rmSync(out, { recursive: true, force: true });
	rmSync(outside, { recursive: true, force: true });
});

function runBundle(...args: string[]) {
	return spawnSync(["bun", join(out, "khazad.js"), ...args], { cwd: outside });
}

describe("buildPackage", () => {
	test("writes a publishable manifest: root version, bun bin, no dependency, not private", () => {
		const manifest = JSON.parse(readFileSync(join(out, "package.json"), "utf8"));
		const rootVersion = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version;

		expect(manifest).toMatchObject({ name: "khazad", version: rootVersion, bin: { khazad: "./khazad.js" } });
		expect(manifest.private).toBeUndefined();
		expect(manifest.dependencies).toBeUndefined();
		expect(manifest.engines).toEqual({ bun: ">=1.4.4" });
		expect(manifest.publishConfig).toEqual({ access: "public" });
	});

	test("describes the package as the repo does, with its search keywords", () => {
		const manifest = JSON.parse(readFileSync(join(out, "package.json"), "utf8"));

		expect(manifest.description).toBe(
			"Measure, audit and secure PostgreSQL from your SQL and Drizzle or Prisma code on a local database: real EXPLAIN ANALYZE, measured fixes, security checks, every change rolled back. Built for AI agents.",
		);
		expect(manifest.keywords).toEqual(
			expect.arrayContaining(["prisma", "security", "rls", "sql-injection", "github-action", "ai-agents"]),
		);
	});

	test("ships a README that renders outside the repo: no relative target, no bare video URL", () => {
		const readme = readFileSync(join(out, "README.md"), "utf8").replace(/^```[\s\S]*?^```/gm, "");

		expect(readme).not.toMatch(/(?:src|srcset|href)="(?![a-z]+:|#)|\]\((?![a-z]+:|#)/);
		expect(readme).not.toMatch(/^https:\/\/github\.com\/user-attachments/m);
	});

	test("is an OpenCode plugin whose bin/khazad runs the bundle next to it", async () => {
		const manifest = JSON.parse(readFileSync(join(out, "package.json"), "utf8"));
		const { default: plugin } = await import(join(out, manifest.exports["."]));
		const shim = spawnSync([join(out, "bin", "khazad"), "rules"], { cwd: outside });

		expect(plugin).toMatchObject({ id: "khazad", setup: expect.any(Function) });
		expect(shim.stdout.toString()).toContain("seq_scan");
	});

	test("ships the bundle with its bun shebang plus the agent adapters and the rule fiches", () => {
		expect(readFileSync(join(out, "khazad.js"), "utf8").startsWith("#!/usr/bin/env bun\n")).toBe(true);
		expect(statSync(join(out, "khazad.js")).mode & 0o111).not.toBe(0);
		expect(existsSync(join(out, "tools", "agents", "generated", "claude", "sql-optimizer.md"))).toBe(true);
		expect(readdirSync(join(out, "docs", "rules")).length).toBe(readdirSync(join(ROOT, "docs", "rules")).length);
	});

	test("keeps the MCP SDK out of the CLI: it sits in its own mcp.js, run by khazad mcp", () => {
		const sdkError = "StdioServerTransport already started";

		expect(readFileSync(join(out, "khazad.js"), "utf8")).not.toContain(sdkError);
		expect(readFileSync(join(out, "mcp.js"), "utf8")).toContain(sdkError);
	});

	test("ships the licence of every package it bundles", () => {
		const licences = readdirSync(join(out, "licenses"));

		expect(licences).toEqual(
			expect.arrayContaining(["@modelcontextprotocol-server.txt", "@modelcontextprotocol-core.txt", "zod.txt"]),
		);
		expect(readFileSync(join(out, "licenses", "zod.txt"), "utf8")).toContain("Permission is hereby granted");
	});

	test("runs from outside any checkout: help, a rule fiche and a copy mode install", () => {
		const help = runBundle("--help");
		const rule = runBundle("rules");
		const dir = join(outside, "agents");
		const install = runBundle("install", "--harness", "claude", "--dir", dir, "--commands-dir", dir);

		expect(help.exitCode).toBe(0);
		expect(help.stdout.toString()).toContain("install");
		expect(rule.exitCode).toBe(0);
		expect(rule.stdout.toString().length).toBeGreaterThan(0);
		expect(install.exitCode).toBe(0);
		expect(install.stdout.toString()).toContain("copied");
		expect(existsSync(join(dir, "sql-optimizer.md"))).toBe(true);
	});
});
