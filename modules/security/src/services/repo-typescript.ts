import { type InstalledPackage, installedPackage } from "@packages/kit/repo-modules";
import { isTypeScriptApi } from "./code-scan.ts";
import type { TypeScriptApi } from "./source-scope.ts";

const COMPAT_PACKAGE = "@typescript/typescript6";

export interface RepoTypeScript {
	installed: InstalledPackage | undefined;
	api: TypeScriptApi | undefined;
}

export async function repoTypeScript(repo: string): Promise<RepoTypeScript> {
	const candidates = [
		installedPackage("typescript", repo),
		installedPackage(COMPAT_PACKAGE, repo, "typescript"),
		installedPackage(COMPAT_PACKAGE, repo),
	].filter((candidate) => candidate !== undefined);

	for (const installed of candidates) {
		const api = await loadApi(installed);

		if (api) return { installed, api };
	}

	return { installed: candidates[0], api: undefined };
}

export function missingParserReason(repo: string, installed: InstalledPackage | undefined): string {
	if (!installed)
		return `no typescript resolves from ${repo}: the code rules parse with the repo's own typescript, install it`;

	return `typescript ${installed.version} has no parser API the code rules can use: install ${COMPAT_PACKAGE} next to it as a dev dependency`;
}

async function loadApi(installed: InstalledPackage): Promise<TypeScriptApi | undefined> {
	const loaded: unknown = await import(installed.entry);
	const api = typeof loaded === "object" && loaded !== null ? Reflect.get(loaded, "default") : undefined;

	if (isTypeScriptApi(api)) return api;

	return isTypeScriptApi(loaded) ? loaded : undefined;
}
