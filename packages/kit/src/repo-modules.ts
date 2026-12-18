import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { KhazadError, UsageError } from "./errors.ts";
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

	if (!resolved)
		throw new KhazadError(
			`cannot resolve ${specifier} from ${packageDir}: run the repo's install, or point --repo at the package using ${orm}.`,
		);

	return resolved;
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

/** The directory, version and manifest of an installed package. */
export interface PackageRoot {
	dir: string;
	version: string;
	manifest: JsonObject;
}

/**
 * Directory and manifest of the package `name` that owns a resolved entry file, walking up from it.
 * Contract: undefined when no enclosing package.json carries that name.
 */
export function packageRoot(entryPath: string, name: string): PackageRoot | undefined {
	let current = dirname(entryPath);

	while (dirname(current) !== current) {
		const manifestPath = join(current, "package.json");
		const manifest: unknown = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, "utf8")) : undefined;

		if (isObject(manifest) && manifest.name === name)
			return { dir: current, version: str(manifest, "version"), manifest };

		current = dirname(current);
	}

	return undefined;
}

/**
 * Names of the dependencies, dev dependencies and peer dependencies of a package directory.
 * Contract: throws a UsageError naming `orm` when the directory has no package.json.
 */
export function dependencyNames(packageDir: string, orm: string): string[] {
	const manifestPath = join(packageDir, "package.json");

	if (!existsSync(manifestPath))
		throw new UsageError(`no package.json in ${packageDir}: --repo must be the package that depends on ${orm}.`);

	const manifest: unknown = JSON.parse(readFileSync(manifestPath, "utf8"));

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
