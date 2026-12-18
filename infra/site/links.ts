import { dirname, join, normalize, relative } from "node:path/posix";

const ATTRIBUTE = /\b(href|src|srcset|poster)="([^"]*)"/g;
const EXTERNAL = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
const ANCHOR_ID = /\bid="([^"]+)"/g;

/** Where a repo path ends up: the output link to put in the page, or undefined when it goes nowhere. */
export type LinkResolver = (repoPath: string, hash: string) => string | undefined;

/** The link from the output page `from` to the output file `to`, relative so the site works under any base path. */
export function relativeLink(from: string, to: string): string {
	return relative(dirname(from), to);
}

function isInternal(value: string): boolean {
	return value !== "" && !value.startsWith("#") && !EXTERNAL.test(value);
}

function splitHash(value: string): [path: string, hash: string] {
	const index = value.indexOf("#");

	return index === -1 ? [value, ""] : [value.slice(0, index), value.slice(index)];
}

function toRepoPath(sourcePath: string, path: string): string {
	return normalize(join(dirname(sourcePath), path)).replace(/\/$/, "");
}

/**
 * Rewrites the relative `href`, `src`, `srcset` and `poster` of the html rendered from the repo file
 * `sourcePath` through `resolve`. External links, same page anchors and links `resolve` does not
 * know are left as written, so the link check reports the unknown ones.
 */
export function rewriteLinks(html: string, sourcePath: string, resolve: LinkResolver): string {
	return html.replace(ATTRIBUTE, (match, name: string, value: string) => {
		if (!isInternal(value)) return match;

		const [path, hash] = splitHash(value);
		const repoPath = toRepoPath(sourcePath, path);
		const resolved = repoPath.startsWith("..") ? undefined : resolve(repoPath, hash);

		return resolved === undefined ? match : `${name}="${resolved}"`;
	});
}

function anchorsOf(html: string): Set<string> {
	return new Set([...html.matchAll(ANCHOR_ID)].flatMap(([, id]) => id ?? []));
}

function linkProblem(page: string, value: string, pages: ReadonlyMap<string, string>, assets: Set<string>) {
	const [path, hash] = splitHash(value);
	const target = path === "" ? page : normalize(join(dirname(page), path));
	const targetHtml = pages.get(target);

	if (targetHtml === undefined && !assets.has(target)) return `${page}: href ${value} points to no page`;

	if (hash === "" || targetHtml === undefined) return undefined;

	if (anchorsOf(targetHtml).has(decodeURIComponent(hash.slice(1)))) return undefined;

	return `${page}: href ${value} has no anchor ${hash.slice(1)} in ${target}`;
}

/**
 * The internal links of the output `pages` (output path to html) that go nowhere: to a page or asset
 * that is not in the output, or to an anchor the target page has no heading for. `assets` are the
 * other output files. Messages in page then document order; empty when every link resolves.
 */
export function brokenLinks(pages: ReadonlyMap<string, string>, assets: Iterable<string> = []): string[] {
	const assetPaths = new Set(assets);

	return [...pages].flatMap(([page, html]) =>
		[...html.matchAll(ATTRIBUTE)].flatMap(([, , value = ""]) =>
			isInternal(value) || value.startsWith("#") ? (linkProblem(page, value, pages, assetPaths) ?? []) : [],
		),
	);
}
