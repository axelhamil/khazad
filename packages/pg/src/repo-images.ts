import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { findGitRoot } from "./url.ts";

const SCAN_MAX_DEPTH = 4;
const SKIPPED_DIRS = new Set(["node_modules", ".git", "dist", "build", ".next", ".turbo", "coverage", "vendor"]);
const IMAGE_FILE = /^(docker-compose.*\.ya?ml|compose.*\.ya?ml|Dockerfile.*|.*\.Dockerfile)$/i;
const IMAGE_REF = /(?:image:\s*|FROM\s+)["']?([\w./-]*(?:postgres|postgis|pgvector|timescaledb)[\w./-]*):([\w.-]+)/gi;

/** Repo to scan for images: --repo, else the git root of the working directory. */
export function resolveRepo(flag: string | undefined, cwd: string): string | undefined {
	if (flag) return resolve(cwd, flag);

	return findGitRoot(cwd);
}

/** A postgres image reference found in a compose file or Dockerfile; `major` is undefined when the tag has no version. */
export interface ImageRef {
	file: string;
	image: string;
	tag: string;
	major: number | undefined;
}

/** Postgres images referenced by compose files and Dockerfiles under the repo, with their major version. */
export function findPostgresImages(root: string): ImageRef[] {
	return listImageFiles(root, 0).flatMap((path) =>
		[...readFileSync(path, "utf8").matchAll(IMAGE_REF)].map((match) => {
			const tag = match[2] ?? "";

			return {
				file: relative(root, path),
				image: match[1] ?? "",
				tag,
				major: majorOfTag(tag),
			};
		}),
	);
}

function listImageFiles(directory: string, depth: number): string[] {
	if (depth > SCAN_MAX_DEPTH) return [];

	return readdirSync(directory).flatMap((name) => {
		const path = join(directory, name);

		if (SKIPPED_DIRS.has(name) || (name.startsWith(".") && safeIsDirectory(path))) return [];

		if (safeIsDirectory(path)) return listImageFiles(path, depth + 1);

		return IMAGE_FILE.test(name) ? [path] : [];
	});
}

function safeIsDirectory(path: string): boolean {
	try {
		return statSync(path).isDirectory();
	} catch {
		return false;
	}
}

function majorOfTag(tag: string): number | undefined {
	const match = /^(?:pg)?(\d+)/.exec(tag) ?? /pg(\d+)/.exec(tag);

	return match?.[1] ? Number(match[1]) : undefined;
}
