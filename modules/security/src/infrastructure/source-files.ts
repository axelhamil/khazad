import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { UsageError } from "@packages/kit/errors";
import { Glob } from "bun";

const SOURCES = new Glob("**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}");
const SKIPPED_DIRS = new Set(["node_modules", "dist", "build", "out", "coverage", ".next", ".turbo"]);
const DECLARATION = /\.d\.[cm]?ts$/;

export function sourceFiles(paths: readonly string[]): string[] {
	const files = paths.flatMap(filesUnder);

	return [...new Set(files)].sort();
}

export function readSource(path: string): string {
	return readFileSync(path, "utf8");
}

export function dependencyLine(manifestPath: string, name: string): number | undefined {
	if (!existsSync(manifestPath)) return undefined;

	const index = readFileSync(manifestPath, "utf8")
		.split("\n")
		.findIndex((line) => line.includes(`"${name}"`));

	return index === -1 ? undefined : index + 1;
}

function filesUnder(path: string): string[] {
	if (!existsSync(path)) throw new UsageError(`cannot read ${path}: check --repo and --path.`);

	if (statSync(path).isFile()) return [path];

	return [...SOURCES.scanSync({ cwd: path, onlyFiles: true })]
		.filter((file) => !DECLARATION.test(file) && !isSkipped(file))
		.map((file) => join(path, file));
}

function isSkipped(file: string): boolean {
	return file.split(/[\\/]/).some((segment) => SKIPPED_DIRS.has(segment));
}

export function existingDir(path: string): string | undefined {
	return existsSync(path) && statSync(path).isDirectory() ? path : undefined;
}
