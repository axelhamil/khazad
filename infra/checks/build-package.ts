import { chmodSync, copyFileSync, cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { npmReadme } from "./npm-readme.ts";

const BUNDLES = {
	"khazad.js": "apps/cli/src/main.ts",
	"mcp.js": "apps/mcp/src/main.ts",
	"opencode-plugin.js": "apps/opencode-plugin/src/plugin.ts",
};
const ASSETS = ["bin", "tools/agents/generated", "docs/rules", "LICENSE", "NOTICE.md"];
const LICENSES_DIR = "licenses";
const PACKAGE_FILES = [...Object.keys(BUNDLES), ...ASSETS, LICENSES_DIR, "README.md"];

const BUNDLED_PACKAGE = /^(.*node_modules\/((?:@[^/]+\/)?[^/]+))\//;

const BUN_RANGE = ">=1.4.4";

/**
 * Stages the package npm publishes into `outDir` (emptied first): `apps/cli` bundled in one
 * `khazad.js` that runs on Bun (so no dependency is declared), the MCP server in its own `mcp.js` (so the CLI
 * never loads the MCP SDK), the OpenCode plugin bundled next to them as the package's import entry, the
 * `bin/khazad` shim, the generated agent adapters, the rule fiches, the licence of every bundled package, the
 * README rewritten for npm and a manifest built from `apps/cli/package.json` with the version of the root
 * manifest, the only one release-please bumps. Workspace packages are private TS source, so none is published.
 */
export async function buildPackage(root: string, outDir: string): Promise<void> {
	rmSync(outDir, { recursive: true, force: true });
	mkdirSync(outDir, { recursive: true });

	const inputs: string[] = [];

	for (const [name, entry] of Object.entries(BUNDLES)) inputs.push(...(await bundle(join(root, entry), outDir, name)));

	copyLicenses(inputs, join(outDir, LICENSES_DIR));

	chmodSync(join(outDir, "khazad.js"), 0o755);
	copyAssets(root, outDir);
	writeReadme(root, outDir);
	writeFileSync(join(outDir, "package.json"), `${JSON.stringify(manifest(root), null, "\t")}\n`);
}

/** Bundles one entry point and returns the absolute paths of the files that went in it. */
async function bundle(entrypoint: string, outdir: string, naming: string): Promise<string[]> {
	const result = await Bun.build({ entrypoints: [entrypoint], target: "bun", outdir, naming, metafile: true });

	if (!result.success) throw new Error(`bundling ${naming} failed:\n${result.logs.join("\n")}`);

	return Object.keys(result.metafile?.inputs ?? {}).map((path) => resolve(path));
}

function copyLicenses(inputs: readonly string[], dir: string): void {
	const packages = new Map(
		inputs.flatMap((input) => {
			const [, path, name] = BUNDLED_PACKAGE.exec(input) ?? [];

			return path && name ? [[name, path] as const] : [];
		}),
	);

	if (packages.size === 0) throw new Error("no bundled package found: the licences to ship are unknown.");

	mkdirSync(dir);

	for (const [name, path] of packages) {
		const license = readdirSync(path).find((file) => /^licen[cs]e/i.test(file));

		if (!license) throw new Error(`${name} is bundled but has no licence file in ${path}.`);

		copyFileSync(join(path, license), join(dir, `${name.replace("/", "-")}.txt`));
	}
}

function copyAssets(root: string, outDir: string): void {
	for (const entry of ASSETS) cpSync(join(root, entry), join(outDir, entry), { recursive: true });
}

function writeReadme(root: string, outDir: string): void {
	const readme = readFileSync(join(root, "README.md"), "utf8");

	writeFileSync(join(outDir, "README.md"), npmReadme(readme, readVersion(join(root, "package.json"))));
}

interface CliManifest {
	name: string;
	description: string;
	license: string;
	repository: { url: string };
	homepage: string;
	bugs: string;
	keywords: string[];
}

function manifest(root: string) {
	const cli = readCliManifest(join(root, "apps", "cli", "package.json"));

	return {
		name: cli.name,
		version: readVersion(join(root, "package.json")),
		description: cli.description,
		license: cli.license,
		repository: { type: "git", url: cli.repository.url },
		homepage: cli.homepage,
		bugs: cli.bugs,
		keywords: cli.keywords,
		type: "module",
		bin: { khazad: "./khazad.js" },
		exports: { ".": "./opencode-plugin.js" },
		files: PACKAGE_FILES,
		engines: { bun: BUN_RANGE },
		publishConfig: { access: "public" },
	};
}

function readVersion(path: string): string {
	const version = Reflect.get(readJson(path), "version");

	if (typeof version !== "string") throw new Error(`${path} has no version.`);

	return version;
}

function readCliManifest(path: string): CliManifest {
	const json = readJson(path);
	const repository = Reflect.get(json, "repository");
	const keywords = Reflect.get(json, "keywords");
	const name = Reflect.get(json, "name");
	const description = Reflect.get(json, "description");
	const license = Reflect.get(json, "license");
	const homepage = Reflect.get(json, "homepage");
	const bugs = Reflect.get(json, "bugs");
	const url = typeof repository === "object" && repository !== null ? Reflect.get(repository, "url") : undefined;

	if (
		typeof name !== "string" ||
		typeof description !== "string" ||
		typeof license !== "string" ||
		typeof homepage !== "string" ||
		typeof bugs !== "string" ||
		typeof url !== "string" ||
		!Array.isArray(keywords)
	)
		throw new Error(`${path} is missing a field the published manifest copies.`);

	return { name, description, license, repository: { url }, homepage, bugs, keywords: keywords.map(String) };
}

function readJson(path: string): object {
	const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));

	if (typeof parsed !== "object" || parsed === null) throw new Error(`${path} is not a JSON object.`);

	return parsed;
}

if (import.meta.main) {
	const root = resolve(import.meta.dir, "..", "..");

	await buildPackage(root, join(root, "dist", "package"));
}
