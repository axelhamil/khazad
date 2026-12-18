import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { CryptoHasher, spawnSync } from "bun";
import manifest from "../../.release-please-manifest.json";
import releaseConfig from "../../release-please-config.json";
import { actionPinProblems } from "./action-pins.ts";
import { buildPackage } from "./build-package.ts";
import { trackedFiles } from "./tracked-files.ts";

const REQUIRED_DIRS = ["tools/agents/generated", "docs/rules", "licenses"];
const REQUIRED_FILES = ["mcp.js", "opencode-plugin.js", "bin/khazad"];
const FORBIDDEN = [/__TESTS__/, /\.test\.ts$/, /^fixtures\//, /\.superpowers/, /^src\//, /^apps\//];
const NPM_TOKENS = ["NODE_AUTH_TOKEN", "NPM_TOKEN"];
const RELEASE_HISTORY = "CHANGELOG.md";

/** Problems of the file list `npm pack` would publish: assets missing, tests, fixtures or sources inside. */
export function packedFileProblems(files: readonly string[]): string[] {
	const missing = [
		...REQUIRED_DIRS.filter((dir) => !files.some((file) => file.startsWith(`${dir}/`))),
		...REQUIRED_FILES.filter((path) => !files.includes(path)),
	].map((path) => `${path} is missing from the tarball`);
	const leaked = files
		.filter((file) => FORBIDDEN.some((pattern) => pattern.test(file)))
		.map((file) => `${file} must not be in the tarball`);

	return [...missing, ...leaked];
}

/** Problems of `release.yml` as an OIDC publisher: no `id-token: write`, no `npm publish`, any npm token. */
export function publishWorkflowProblems(workflow: string): string[] {
	const problems = [
		...(workflow.includes("id-token: write") ? [] : ["release.yml lacks `id-token: write`"]),
		...(workflow.includes("npm publish") ? [] : ["release.yml never runs `npm publish`"]),
	];
	const tokens = NPM_TOKENS.filter((token) => workflow.includes(token)).map(
		(token) => `release.yml references an npm token (${token})`,
	);

	return [...problems, ...tokens];
}

/** The README must carry the sha256 of `scripts/install.sh`, so a changed script cannot ship with a stale pin. */
export function installScriptProblems(readme: string, scriptSha256: string): string[] {
	return readme.includes(scriptSha256) ? [] : [`README.md must pin the sha256 of scripts/install.sh: ${scriptSha256}`];
}

function docPinProblems(root: string): string[] {
	const docs = trackedFiles(root, ["*.md"])
		.filter((path) => path !== RELEASE_HISTORY)
		.map((path) => ({ path, text: readFileSync(join(root, path), "utf8") }));
	const bumpedPaths = releaseConfig.packages["."]["extra-files"].map((file) => file.path);

	return actionPinProblems(docs, manifest["."], bumpedPaths);
}

function packedFiles(packageDir: string): string[] {
	const result = spawnSync(["npm", "pack", "--dry-run", "--json"], { cwd: packageDir });

	if (!result.success) throw new Error(`npm pack --dry-run failed: ${result.stderr.toString()}`);

	const parsed: unknown = JSON.parse(result.stdout.toString());
	const files = Array.isArray(parsed) ? Reflect.get(parsed[0] ?? {}, "files") : undefined;

	if (!Array.isArray(files)) throw new Error("npm pack --dry-run --json listed no files");

	return files.map((file) => String(Reflect.get(file, "path")));
}

async function main(): Promise<number> {
	const root = resolve(import.meta.dir, "..", "..");
	const out = mkdtempSync(join(tmpdir(), "khazad-check-package-"));

	try {
		await buildPackage(root, out);

		const script = readFileSync(join(root, "scripts", "install.sh"));
		const problems = [
			...packedFileProblems(packedFiles(out)),
			...publishWorkflowProblems(readFileSync(join(root, ".github", "workflows", "release.yml"), "utf8")),
			...installScriptProblems(
				readFileSync(join(root, "README.md"), "utf8"),
				new CryptoHasher("sha256").update(script).digest("hex"),
			),
			...docPinProblems(root),
		];

		for (const problem of problems) console.error(problem);

		return problems.length === 0 ? 0 : 1;
	} finally {
		rmSync(out, { recursive: true, force: true });
	}
}

if (import.meta.main) process.exitCode = await main();
