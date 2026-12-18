import { relativeLink } from "./links.ts";
import { STYLE } from "./theme.ts";

/** Where the site is published: canonical and social URLs are absolute, every other link is relative. */
export const SITE_URL = "https://axelhamil.github.io/khazad/";

/** Where the repo lives, for the links to files the site does not publish. */
export const REPO_URL = "https://github.com/axelhamil/khazad";

/** What a page says about itself in its `<head>`: title, description, extra style and structured data. */
export interface Head {
	slug: string;
	title: string;
	description: string;
	style: string;
	jsonLd?: string;
	base?: string;
}

const THEME_INIT = `(()=>{const r=document.documentElement;r.classList.add("js");try{const t=localStorage.getItem("khazad-theme");if(t==="dark"||t==="light")r.dataset.theme=t}catch{}})()`;

const BEHAVIOUR = `(()=>{const r=document.documentElement,dark=matchMedia("(prefers-color-scheme: dark)"),toggles=document.querySelectorAll("[data-theme-toggle]");const current=()=>r.dataset.theme??(dark.matches?"dark":"light");const label=()=>{for(const b of toggles)b.setAttribute("aria-label",current()==="dark"?"Switch to the light theme":"Switch to the dark theme")};for(const b of toggles)b.addEventListener("click",()=>{const next=current()==="dark"?"light":"dark";r.dataset.theme=next;try{localStorage.setItem("khazad-theme",next)}catch{}label()});dark.addEventListener("change",label);label();for(const b of document.querySelectorAll("[data-copy]"))b.addEventListener("click",async()=>{const text=b.dataset.copy||b.closest(".code")?.querySelector("pre")?.innerText||"";try{await navigator.clipboard.writeText(text.trim());b.textContent="Copied"}catch{b.textContent="Select and copy"}b.dataset.done="";setTimeout(()=>{b.textContent="Copy";delete b.dataset.done},1600)});const side=document.querySelector(".side"),here=side?.querySelector("[aria-current=page]");if(side&&here&&here.offsetTop>side.clientHeight)side.scrollTop=here.offsetTop-side.clientHeight/2})()`;

const ICON_SUN = `<svg class="only-dark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/></svg>`;
const ICON_MOON = `<svg class="only-light" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.6A8.5 8.5 0 0 1 9.4 4a8.5 8.5 0 1 0 10.6 10.6Z"/></svg>`;
const ICON_GITHUB = `<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0a8 8 0 0 0-2.53 15.59c.4.07.55-.17.55-.38v-1.33c-2.23.48-2.7-1.07-2.7-1.07-.36-.93-.89-1.17-.89-1.17-.73-.5.05-.49.05-.49.8.06 1.23.83 1.23.83.71 1.23 1.87.87 2.33.66.07-.52.28-.87.5-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.28.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48v2.2c0 .21.15.46.55.38A8 8 0 0 0 8 0Z"/></svg>`;

const BAR_LINKS: readonly { slug: string; label: string; section: string }[] = [
	{ slug: "guide.html", label: "Guide", section: "guide.html" },
	{ slug: "rules/index.html", label: "Rules", section: "rules/" },
	{ slug: "demos.html", label: "Demos", section: "demos.html" },
	{ slug: "cli.html", label: "CLI", section: "cli.html" },
];

const FOOT_LINKS: readonly { slug: string; label: string }[] = [
	{ slug: "guide.html", label: "Guide" },
	{ slug: "cli.html", label: "CLI reference" },
	{ slug: "rules/index.html", label: "Rules" },
	{ slug: "eval/real-app.html", label: "Real app eval" },
	{ slug: "security.html", label: "Security" },
];

/** Text safe inside html content and double quoted attributes. */
export function escapeHtml(text: string): string {
	return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** The absolute URL of an output page, the directory form for an `index.html`. */
export function pageUrl(slug: string): string {
	return `${SITE_URL}${slug.replace(/(^|\/)index\.html$/, "$1")}`;
}

function barItem(from: string, link: (typeof BAR_LINKS)[number]): string {
	const current = from === link.slug || (link.section.endsWith("/") && from.startsWith(link.section));
	const aria = current ? ' aria-current="page"' : "";

	return `<li><a href="${relativeLink(from, link.slug)}"${aria}>${link.label}</a></li>`;
}

function bar(from: string): string {
	const items = BAR_LINKS.map((link) => barItem(from, link)).join("");

	return `<header class="bar"><a class="brand" href="${relativeLink(from, "index.html")}" aria-label="khazad home">khazad</a><nav aria-label="Main"><ul>${items}</ul></nav><div class="end"><a class="icon-button" href="${REPO_URL}" aria-label="khazad on GitHub">${ICON_GITHUB}</a><button class="icon-button" type="button" data-theme-toggle aria-label="Switch theme">${ICON_SUN}${ICON_MOON}</button></div></header>`;
}

function footer(from: string): string {
	const pages = FOOT_LINKS.map(({ slug, label }) => `<li><a href="${relativeLink(from, slug)}">${label}</a></li>`);
	const outside = [
		`<li><a href="${REPO_URL}">GitHub</a></li>`,
		`<li><a href="https://www.npmjs.com/package/khazad">npm</a></li>`,
		`<li><a href="${REPO_URL}/releases">Releases</a></li>`,
	];

	return `<footer class="foot"><div class="wrap"><ul>${[...pages, ...outside].join("")}</ul><p>MIT licensed. khazad reimplements ideas from Dexter, PgHero and Postgres MCP Pro, credited in <a href="${REPO_URL}/blob/main/NOTICE.md">NOTICE.md</a>.</p><p class="name">Khazad-dûm was delved deeper than any other hall, until the dwarves dug too greedily and too deep. khazad digs as deep into your query plans, and puts every stone back: each run ends in a rollback.</p></div></footer>`;
}

function head(meta: Head): string {
	const url = pageUrl(meta.slug);
	const title = escapeHtml(meta.title);
	const description = escapeHtml(meta.description);
	const jsonLd = meta.jsonLd ? `<script type="application/ld+json">${meta.jsonLd}</script>` : "";
	const base = meta.base ? `\n<base href="${meta.base}">` : "";

	return `<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">${base}
<title>${title}</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${url}">
<link rel="icon" href="${relativeLink(meta.slug, "assets/favicon.svg")}" type="image/svg+xml">
<meta name="theme-color" content="#0A101D" media="(prefers-color-scheme: dark)">
<meta name="theme-color" content="#F3F5FA" media="(prefers-color-scheme: light)">
<meta property="og:type" content="website">
<meta property="og:site_name" content="khazad">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${SITE_URL}assets/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="khazad: the pillared hall of a dwarf kingdom drawn in fine lines, and the line Speak, friend, and EXPLAIN.">
<meta name="twitter:card" content="summary_large_image">
<script>${THEME_INIT}</script>
<style>${STYLE}${meta.style}</style>${jsonLd}
</head>`;
}

/**
 * A full html document: head (title, description, canonical, social card, theme), the top bar, `main`
 * and the footer. Every link it writes is relative to `meta.slug`, so the site works under any base
 * path; only canonical and social URLs are absolute. A small script sets the theme and the copy buttons.
 */
export function htmlDocument(meta: Head, main: string): string {
	return `<!doctype html>
<html lang="en">
${head(meta)}
<body>
<a class="skip" href="#content">Skip to content</a>
${bar(meta.slug)}
${main}
${footer(meta.slug)}
<script>${BEHAVIOUR}</script>
</body>
</html>
`;
}
