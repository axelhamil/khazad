import { expect } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..", "..");

/** The directory of the golden files, their seed and their query. */
export const GOLDEN_DIR = join(import.meta.dir, "golden");

/** Replaces the checkout path, the temporary directories and the Bun version, which change from one machine to the next. */
export function machineMasked(text: string): string {
	return text
		.replaceAll(REPO_ROOT, "REPO")
		.replace(/\/tmp\/khazad-golden-\w+/g, "TMP")
		.replace(/bun \d+\.\d+\.\d+/g, "bun V");
}

/**
 * Also replaces what changes from one database run to the next (ports, server versions, timings, buffer
 * reads), so the rest of a measured output can be compared byte for byte.
 */
function masked(text: string): string {
	return machineMasked(text)
		.replace(/127\.0\.0\.1:\d+/g, "127.0.0.1:PORT")
		.replace(/\b\d+[smhd] ago\b/g, "T ago")
		.replace(/(counters cover|scanned in) \d[\w.]*/g, "$1 T")
		.replace(/"(age|analyzeAge|counters_age_seconds|\w*Ms\w+|cold|median|min|max)": -?[\d.e-]+/g, '"$1": T')
		.replace(/"uri": "file:\/\/[^"]*"/g, '"uri": "ROOT"')
		.replace(/PostgreSQL [^\n"]+/g, "PostgreSQL V")
		.replace(/"(version|versionNum)": ("[^"]*"|\d+)/g, '"$1": V')
		.replace(/"(\w*Ms|ms|timeChange|sharedRead)": -?[\d.e-]+/g, '"$1": T')
		.replace(/actual time=[\d.]+\.\.[\d.]+/g, "actual time=T")
		.replace(/(Time|time)[:=] ?[\d.]+( ms)?/g, "$1=T")
		.replace(/read=\d+/g, "read=R")
		.replace(/\bms=[\d.]+/g, "ms=T")
		.replace(/Memory: \d+kB/g, "Memory: M")
		.replace(/time [+-]?[\d.]+ %/g, "time D")
		.replace(/[+-]?[\d.]+ %/g, "D")
		.replace(/[\d.]+ m?s\b/g, "T")
		.replace(/\bnew\b/g, "D")
		.replace(/^(shared read|execution|planning|serialize|jit).*$/gm, "$1 T")
		.replace(/ {2,}/g, "  ")
		.replace(/ +$/gm, "");
}

/**
 * Compares `text`, masked by `mask`, with `golden/<name>.golden`; writes the file first when it is missing or
 * when UPDATE_GOLDEN=1, so a deliberate output change is one rerun and a reviewed diff.
 */
export function expectGolden(name: string, text: string, mask: (text: string) => string = masked): void {
	const path = join(GOLDEN_DIR, `${name}.golden`);
	const actual = mask(text);

	if (process.env.UPDATE_GOLDEN === "1" || !existsSync(path)) writeFileSync(path, actual);

	expect(actual).toBe(readFileSync(path, "utf8"));
}
