import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { brokenLinks, type LinkResolver, relativeLink, rewriteLinks } from "./links.ts";
import { collectPages, type Page } from "./pages.ts";
import { layout, renderMarkdown } from "./render.ts";

/** Where the repo lives, for the links to files the site does not publish. */
const REPO_URL = "https://github.com/axelhamil/khazad";
const ASSETS_DIR = "docs/assets";

/** The site as output path to content, and what is wrong with it (empty when it can be published). */
export interface SiteBuild {
	files: Map<string, string | Uint8Array>;
	problems: string[];
}

function assetFiles(root: string): Map<string, Uint8Array> {
	const dir = join(root, ASSETS_DIR);

	if (!existsSync(dir)) return new Map();

	return new Map(
		readdirSync(dir)
			.sort()
			.map((name) => [`assets/${name}`, readFileSync(join(dir, name))]),
	);
}

function repoLink(root: string, repoPath: string, hash: string): string | undefined {
	if (!existsSync(join(root, repoPath))) return undefined;

	const kind = statSync(join(root, repoPath)).isDirectory() ? "tree" : "blob";

	return `${REPO_URL}/${kind}/main/${repoPath}${hash}`;
}

function resolverFor(root: string, from: Page, pages: readonly Page[]): LinkResolver {
	const slugs = new Map(pages.flatMap((page) => (page.source ? [[page.source, page.slug] as const] : [])));

	return (repoPath, hash) => {
		const slug = slugs.get(repoPath);

		if (slug) return `${relativeLink(from.slug, slug)}${hash}`;

		if (repoPath.startsWith(`${ASSETS_DIR}/`))
			return relativeLink(from.slug, `assets/${repoPath.slice(ASSETS_DIR.length + 1)}`);

		return repoLink(root, repoPath, hash);
	};
}

function render(root: string, page: Page, pages: readonly Page[]): string {
	const body = renderMarkdown(page.markdown);
	const linked = page.source ? rewriteLinks(body, page.source, resolverFor(root, page, pages)) : body;

	return layout(page, pages, linked);
}

function ruleCountProblems(files: ReadonlyMap<string, unknown>, ruleIds: readonly string[]): string[] {
	const pages = [...files.keys()].filter((path) => path.startsWith("rules/") && path !== "rules/index.html");

	return pages.length === ruleIds.length ? [] : [`${pages.length} rule pages for ${ruleIds.length} rule ids`];
}

/**
 * Builds the whole site from the checkout `root`: pure, no network, no clock, so two builds of one
 * tree are identical. `cliHelp` is the text of `khazad --help` and `ruleIds` the rule catalog; each
 * rule id gets exactly one page. Problems: a rule id without a fiche, a page count that differs from
 * the rule ids, every internal link or anchor that goes nowhere.
 */
export function buildSite(root: string, cliHelp: string, ruleIds: readonly string[]): SiteBuild {
	const { pages, problems } = collectPages(root, cliHelp, ruleIds);
	const html = new Map(pages.map((page) => [page.slug, render(root, page, pages)]));
	const assets = assetFiles(root);
	const files = new Map<string, string | Uint8Array>([...html, ...assets]);

	return {
		files,
		problems: [...problems, ...ruleCountProblems(files, ruleIds), ...brokenLinks(html, assets.keys())],
	};
}
