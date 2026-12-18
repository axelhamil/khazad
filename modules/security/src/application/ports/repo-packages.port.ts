/** A package a repo resolves from its own install: its entry file, root directory and version. */
export interface RepoPackage {
	entry: string;
	dir: string;
	version: string;
}

/** Resolves a package from the repo's own install, never from khazad's. */
export interface RepoPackages {
	/** The package `name` as `packageDir` resolves it, undefined when it is not installed there. */
	resolve(name: string, packageDir: string): RepoPackage | undefined;
}
