import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { pageUrl, REPO_URL } from "./document.ts";
import { demoOf, homePage, notFoundPage } from "./home.ts";
import { brokenLinks, type LinkResolver, relativeLink, rewriteLinks } from "./links.ts";
import { collectPages, type Page } from "./pages.ts";
import { layout, renderMarkdown } from "./render.ts";

const ASSETS_DIR = "docs/assets";
const NOT_FOUND = "404.html";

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

function sitemap(slugs: readonly string[]): string {
	const urls = slugs
		.filter((slug) => slug !== NOT_FOUND)
		.sort()
		.map((slug) => `<url><loc>${pageUrl(slug)}</loc></url>`);

	return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
}

/**
 * Builds the whole site from the checkout `root`: pure, no network, no clock, so two builds of one
 * tree are identical. The home page plays the README's first video (its poster the final frame its
 * caption links) and counts `ruleIds`; the README is the guide, `cliHelp` (the text of
 * `khazad --help`) the CLI reference, and each rule id gets exactly one page. Also a not found page and a sitemap of every page. Problems: a rule id without a
 * fiche, a page count that differs from the rule ids, every internal link or anchor that goes nowhere.
 */
export function buildSite(root: string, cliHelp: string, ruleIds: readonly string[]): SiteBuild {
	const { pages, problems } = collectPages(root, cliHelp, ruleIds);
	const assets = assetFiles(root);
	const demo = demoOf(readFileSync(join(root, "README.md"), "utf8"), assets);
	const html = new Map([
		["index.html", homePage({ demo, ruleCount: ruleIds.length })],
		[NOT_FOUND, notFoundPage()],
		...pages.map((page) => [page.slug, render(root, page, pages)] as const),
	]);
	const files = new Map<string, string | Uint8Array>([...html, ...assets, ["sitemap.xml", sitemap([...html.keys()])]]);

	return {
		files,
		problems: [...problems, ...ruleCountProblems(files, ruleIds), ...brokenLinks(html, assets.keys())],
	};
}
