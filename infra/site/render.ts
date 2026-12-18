import { relativeLink } from "./links.ts";
import type { Page } from "./pages.ts";
import { STYLE } from "./theme.ts";

const ATTACHMENT_VIDEO = /<p>(https:\/\/github\.com\/user-attachments\/assets\/[0-9a-f-]+)<\/p>/g;
const CALLOUT = /<blockquote>\n<p>\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\n?/g;
const GROUPS: readonly Page["group"][] = ["Start", "Rules", "Project"];
const NAV_ORDER: Record<"Start" | "Project", readonly string[]> = {
	Start: ["index.html", "demos.html", "cli.html", "security.html"],
	Project: ["roadmap/index.html", "known-limitations.html", "state.html", "contributing.html", "releasing.html"],
};

function escapeHtml(text: string): string {
	return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/**
 * Markdown to html: tables get a scroll wrapper and GitHub alert blockquotes (`> [!WARNING]`) become
 * a `callout` blockquote carrying its kind. Headings carry ids so pages can be linked by anchor. A
 * GitHub user attachment URL alone on its line, which GitHub plays as a video, becomes a `<video>`.
 */
export function renderMarkdown(markdown: string): string {
	return Bun.markdown
		.html(markdown, { headings: true })
		.replace(CALLOUT, (_, kind: string) => `<blockquote class="callout" data-kind="${kind.toLowerCase()}">\n<p>`)
		.replace(/<table>/g, '<div class="scroll"><table>')
		.replace(/<\/table>/g, "</table></div>")
		.replace(ATTACHMENT_VIDEO, '<video src="$1" controls preload="metadata" width="100%"></video>');
}

function navItem(current: Page, page: Page): string {
	const aria = page.slug === current.slug ? ' aria-current="page"' : "";

	return `<li><a href="${relativeLink(current.slug, page.slug)}"${aria}>${escapeHtml(page.title)}</a></li>`;
}

function navGroup(current: Page, pages: readonly Page[], group: Page["group"]): string {
	if (group === "Rules") return rulesGroup(current, pages);

	const items = NAV_ORDER[group]
		.flatMap((slug) => pages.find((page) => page.slug === slug) ?? [])
		.map((page) => navItem(current, page));

	return `<div class="group"><h2>${group}</h2><ul>${items.join("")}</ul></div>`;
}

function rulesGroup(current: Page, pages: readonly Page[]): string {
	const index = pages.find((page) => page.slug === "rules/index.html");
	const rules = pages.filter((page) => page.group === "Rules" && page !== index);
	const open = current.group === "Rules" ? " open" : "";

	if (!index) return "";

	return `<div class="group"><h2>Rules</h2><ul>${navItem(current, index)}<li><details${open}><summary>${rules.length} rule ids</summary><ul>${rules.map((rule) => navItem(current, rule)).join("")}</ul></details></li></ul></div>`;
}

/**
 * The full html document of `page` with `body` as its content: sidebar nav over every page, inline
 * stylesheet, only relative links so the site works under a project path such as `/khazad/`.
 */
export function layout(page: Page, pages: readonly Page[], body: string): string {
	const nav = GROUPS.map((group) => navGroup(page, pages, group)).join("");
	const home = relativeLink(page.slug, "index.html");

	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(page.title === "khazad" ? "khazad" : `${page.title} | khazad`)}</title>
<meta name="description" content="Measure and optimize PostgreSQL queries on a local database, with numbers instead of guesses.">
<style>${STYLE}</style>
</head>
<body>
<aside class="side"><a class="brand" href="${home}">khazad</a><nav aria-label="Documentation"><details class="menu"><summary>Menu</summary>${nav}</details></nav></aside>
<main>
${body}
</main>
</body>
</html>
`;
}
