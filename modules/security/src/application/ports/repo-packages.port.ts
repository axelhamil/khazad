export interface RepoPackage {
	entry: string;
	dir: string;
	version: string;
}

export interface RepoPackages {
	resolve(name: string, packageDir: string): RepoPackage | undefined;
}
