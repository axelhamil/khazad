import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { KhazadError, UsageError } from "./errors.ts";
import { ancestors } from "./files.ts";
import { isObject, type JsonObject, str } from "./values.ts";

/**
 * Package entry resolved from a directory the way the repo would, undefined when it cannot be.
 * Contract: only paths inside a node_modules count, so Bun's auto-install fallback to its global
 * cache never passes for the repo's own install.
 */
export function tryResolve(specifier: string, fromDir: string): string | undefined {
	try {
		const resolved = Bun.resolveSync(specifier, fromDir);

		return resolved.includes(`${sep}node_modules${sep}`) ? resolved : undefined;
	} catch {
		return undefined;
	}
}

/**
 * Package entry resolved from the repo's own install (see `tryResolve`), `orm` naming the library the
 * package is expected to use. Contract: throws a KhazadError telling to install or fix --repo.
 */
export function resolveFrom(specifier: string, packageDir: string, orm: string): string {
	const resolved = tryResolve(specifier, packageDir);

	if (!resolved) throw unresolvedPackage(specifier, packageDir, orm);

	return resolved;
}

/** The error of a package the repo does not resolve, `orm` naming the library the package is expected to use. */
export function unresolvedPackage(specifier: string, packageDir: string, orm: string): KhazadError {
	return new KhazadError(
		`cannot resolve ${specifier} from ${packageDir}: run the repo's install, or point --repo at the package using ${orm}.`,
	);
}

/** Imports a module and checks it is an object namespace. Contract: throws a KhazadError otherwise. */
export async function importObject(path: string): Promise<JsonObject> {
	const loaded: unknown = await import(path);

	if (!isObject(loaded)) throw new KhazadError(`cannot load ${path}.`);

	return loaded;
}

/**
 * Imports a file the user named (snippet, --schema module): a missing file is a UsageError with the
 * path to check, like `--file`, never a runtime error.
 */
export async function importUserFile(path: string, cwd: string): Promise<JsonObject> {
	const absolute = resolve(cwd, path);

	if (!(await Bun.file(absolute).exists()))
		throw new UsageError(`cannot read ${path}: check the path (relative to ${cwd}).`);

	return importObject(absolute);
}

/** A user snippet: its default export, called with what its command binds (`db`, `prisma`, `orm`). */
export type Snippet = (input: JsonObject) => unknown;

/**
 * The default export of a snippet file. Contract: throws a UsageError showing `signature`, the function it
 * must export, when the default export is not a function.
 */
export async function loadSnippet(path: string, cwd: string, signature: string): Promise<Snippet> {
	const loaded = await importUserFile(path, cwd);
	const main = loaded.default;

	if (typeof main !== "function") throw new UsageError(`${path} must export default a function ${signature}`);

	return (input) => main(input);
}

/** A package the repo resolves from its own install: the resolved file, its directory, version and manifest. */
export interface InstalledPackage {
	entry: string;
	dir: string;
	version: string;
	manifest: JsonObject;
}

/**
 * The package `name` as the repo at `packageDir` resolves it (see `tryResolve`), through `specifier` when the
 * wanted entry is not the main one. Contract: undefined when it is not installed there.
 */
export function installedPackage(name: string, packageDir: string, specifier = name): InstalledPackage | undefined {
	const entry = tryResolve(specifier, packageDir);

	if (!entry) return undefined;

	for (const dir of ancestors(dirname(entry))) {
		const manifest = readManifest(dir);

		if (isObject(manifest) && manifest.name === name)
			return { entry, dir, version: str(manifest, "version"), manifest };
	}

	return undefined;
}

function readManifest(dir: string): unknown {
	const path = join(dir, "package.json");

	return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : undefined;
}

/**
 * Names of the dependencies, dev dependencies and peer dependencies of a package directory.
 * Contract: throws a UsageError naming `orm` when the directory has no package.json.
 */
export function dependencyNames(packageDir: string, orm: string): string[] {
	const manifest = readManifest(packageDir);

	if (manifest === undefined)
		throw new UsageError(`no package.json in ${packageDir}: --repo must be the package that depends on ${orm}.`);

	if (!isObject(manifest)) return [];

	return ["dependencies", "devDependencies", "peerDependencies"].flatMap((key) => {
		const group = manifest[key];

		return isObject(group) ? Object.keys(group) : [];
	});
}

/**
 * Calls the method `name` of an object loaded from the repo (a driver client, a pool) and awaits it.
 * Contract: throws a KhazadError when the object has no such method.
 */
export async function callMethod(target: unknown, name: string, args: unknown[]): Promise<unknown> {
	const method: unknown = isObject(target) || typeof target === "function" ? Reflect.get(target, name) : undefined;

	if (typeof method !== "function") throw new KhazadError(`driver object has no ${name}() method.`);

	return await Reflect.apply(method, target, args);
}
