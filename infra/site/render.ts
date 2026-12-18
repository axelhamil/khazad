import { escapeHtml, htmlDocument } from "./document.ts";
import { relativeLink } from "./links.ts";
import { GROUPS, NAV_ORDER, type Page } from "./pages.ts";
import { DOCS_STYLE } from "./theme.ts";

const ATTACHMENT_VIDEO = /<p>(https:\/\/github\.com\/user-attachments\/assets\/[0-9a-f-]+)<\/p>/g;
const CALLOUT = /<blockquote>\n<p>\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\n?/g;
const CODE_BLOCK = /<pre><code(?: class="language-([\w-]+)")?>([\s\S]*?)<\/code><\/pre>/g;
const HEADING_2 = /<h2 id="([^"]+)">([\s\S]*?)<\/h2>/g;
const FIRST_PARAGRAPH = /<p>([\s\S]*?)<\/p>/;
const VERDICT = /^(KEEP|REJECT)(\b[^:\n]*:)?/;
const DESCRIPTION_LENGTH = 160;

/** What a reader can copy as is: shell, SQL and code. A `text` block is a transcript, not a command. */
const COPYABLE = new Set(["sh", "bash", "shell", "sql", "ts", "typescript", "js", "json", "yaml", "yml", "toml"]);

function transcriptLine(line: string, continued: boolean): string {
	if (line.startsWith("$ ")) return `<span class="cmd"><span class="prompt">$</span>${line.slice(1)}</span>`;

	if (continued) return `<span class="cmd">${line}</span>`;

	const verdict = VERDICT.exec(line);

	if (!verdict) return line;

	const kind = verdict[1] === "KEEP" ? "keep" : "reject";

	return `<span class="${kind}">${verdict[0]}</span>${line.slice(verdict[0].length)}`;
}

function transcript(code: string): string {
	let continued = false;

	return code
		.split("\n")
		.map((line) => {
			const html = transcriptLine(line, continued);

			continued = (line.startsWith("$ ") || continued) && line.endsWith("\\");

			return html;
		})
		.join("\n");
}

function codeBlock(language: string | undefined, code: string): string {
	const isTranscript =
		language === "text" && code.split("\n").some((line) => line.startsWith("$ ") || VERDICT.test(line));
	const body = isTranscript ? transcript(code) : code;
	const kind = isTranscript ? " term" : "";
	const lang = language ? ` class="language-${language}"` : "";
	const copy =
		language && COPYABLE.has(language) ? '<button class="copy" type="button" data-copy="">Copy</button>' : "";

	return `<div class="code${kind}"><pre><code${lang}>${body}</code></pre>${copy}</div>`;
}

/**
 * Markdown to html: tables get a scroll wrapper, GitHub alert blockquotes (`> [!WARNING]`) become a
 * `callout` blockquote carrying its kind, and headings carry ids so pages can be linked by anchor. A
 * GitHub user attachment URL alone on its line, which GitHub plays as a video, becomes a `<video>`.
 * Code blocks get a copy button when they hold a command or code, and a `text` block that reads as a
 * terminal transcript gets its `$` lines and KEEP or REJECT verdicts marked.
 */
export function renderMarkdown(markdown: string): string {
	return Bun.markdown
		.html(markdown, { headings: true })
		.replace(CALLOUT, (_, kind: string) => `<blockquote class="callout" data-kind="${kind.toLowerCase()}">\n<p>`)
		.replace(/<table>/g, '<div class="scroll"><table>')
		.replace(/<\/table>/g, "</table></div>")
		.replace(CODE_BLOCK, (_, language: string | undefined, code: string) => codeBlock(language, code))
		.replace(ATTACHMENT_VIDEO, (_, url: string) => videoFigure(url));
}

/** Pixel size of a video's poster, so the player reserves the video's box before it loads. */
export interface FrameSize {
	width: number;
	height: number;
}

/**
 * A GitHub user attachment played inline: controls, metadata only until the reader presses play, an
 * optional poster and, when known, its size (the box then keeps the video's own ratio).
 */
export function videoFigure(url: string, poster?: string, size?: FrameSize): string {
	const still = poster ? ` poster="${poster}"` : "";
	const box = size ? ` width="${size.width}" height="${size.height}"` : "";

	return `<div class="video"><video src="${url}"${still}${box} controls preload="metadata" playsinline></video></div>`;
}

function plainText(html: string): string {
	return html
		.replace(/<[^>]+>/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

/** The first paragraph of `html` as plain text, cut on a word under 160 characters: the meta description. */
function descriptionOf(html: string, fallback: string): string {
	const text = plainText(FIRST_PARAGRAPH.exec(html)?.[1] ?? "");

	if (text === "") return fallback;

	if (text.length <= DESCRIPTION_LENGTH) return text;

	const cut = text.slice(0, DESCRIPTION_LENGTH - 1);

	return `${cut.slice(0, cut.lastIndexOf(" "))}…`;
}

function navItem(current: Page, page: Page): string {
	const aria = page.slug === current.slug ? ' aria-current="page"' : "";
	const title = escapeHtml(page.title).replace(/_/g, "_<wbr>");

	return `<li><a href="${relativeLink(current.slug, page.slug)}"${aria}>${title}</a></li>`;
}

function rulesGroup(current: Page, pages: readonly Page[]): string {
	const index = pages.find((page) => page.slug === "rules/index.html");
	const rules = pages.filter((page) => page.group === "Rules" && page !== index);
	const open = current.group === "Rules" ? " open" : "";

	if (!index) return "";

	return `<div class="group"><h2>Rules</h2><ul>${navItem(current, index)}<li><details${open}><summary>${rules.length} rule ids</summary><ul>${rules.map((rule) => navItem(current, rule)).join("")}</ul></details></li></ul></div>`;
}

function navGroup(current: Page, pages: readonly Page[], group: Page["group"]): string {
	if (group === "Rules") return rulesGroup(current, pages);

	const items = NAV_ORDER[group]
		.flatMap((slug) => pages.find((page) => page.slug === slug) ?? [])
		.map((page) => navItem(current, page));

	return `<div class="group"><h2>${group}</h2><ul>${items.join("")}</ul></div>`;
}

function tableOfContents(body: string): string {
	const entries = [...body.matchAll(HEADING_2)].map(
		([, id = "", text = ""]) => `<li><a href="#${id}">${escapeHtml(plainText(text))}</a></li>`,
	);

	if (entries.length < 2) return "";

	return `<nav class="toc" aria-label="On this page"><p>On this page</p><ul>${entries.join("")}</ul></nav>`;
}

/**
 * The full html document of a documentation `page` with `body` as its content: the sidebar over every
 * page (a menu on narrow screens), the prose, and a table of contents of its `h2` headings on wide ones.
 */
export function layout(page: Page, pages: readonly Page[], body: string): string {
	const nav = GROUPS.map((group) => navGroup(page, pages, group)).join("");
	const sidebar = `<aside class="side"><nav aria-label="Documentation"><details class="menu"><summary>Browse the docs</summary>${nav}</details></nav></aside>`;
	const main = `<div class="shell">${sidebar}<main id="content" class="prose">\n${body}\n</main>${tableOfContents(body)}</div>`;
	const meta = {
		slug: page.slug,
		title: `${page.title} | khazad`,
		description: descriptionOf(body, `${page.title}, in the khazad documentation.`),
		style: DOCS_STYLE,
	};

	return htmlDocument(meta, main);
}
