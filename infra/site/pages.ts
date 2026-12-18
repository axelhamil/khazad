import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseFiche } from "@packages/contract/rule-fiches";

/** One page of the site: where it lands, how the nav shows it, and the markdown it renders. */
export interface Page {
	slug: string;
	title: string;
	group: "Start" | "Rules" | "Project";
	markdown: string;
	source: string | undefined;
}

/** The pages and the problems met while collecting them (a rule id with no fiche). */
export interface Collected {
	pages: Page[];
	problems: string[];
}

const ROOT_DOCS: readonly { path: string; group: Page["group"] }[] = [
	{ path: "SECURITY.md", group: "Start" },
	{ path: "CONTRIBUTING.md", group: "Project" },
	{ path: "RELEASING.md", group: "Project" },
];

const DOCS: readonly string[] = ["docs/known-limitations.md"];

const ROADMAP = "docs/roadmap/ROADMAP.md";
const TICKETS_DIR = "docs/roadmap/tickets";

/** The output path of a repo markdown file: `README.md` is the home, `docs/rules/x.md` is `rules/x.html`. */
function slugOf(path: string): string {
	if (path === "README.md") return "index.html";

	if (path === ROADMAP) return "roadmap/index.html";

	const name = path.replace(/\.md$/, "");

	if (name.startsWith("docs/")) return `${name.slice("docs/".length)}.html`;

	return `${name.toLowerCase()}.html`;
}

function titleOf(markdown: string, fallback: string): string {
	return (/^# (.+)$/m.exec(markdown)?.[1] ?? fallback).replace(/`/g, "").trim();
}

function read(root: string, path: string): string {
	return readFileSync(join(root, path), "utf8");
}

function filePage(root: string, path: string, group: Page["group"], fallbackTitle: string, title?: string): Page {
	const markdown = read(root, path);

	return { slug: slugOf(path), title: title ?? titleOf(markdown, fallbackTitle), group, markdown, source: path };
}

function cliPage(cliHelp: string): Page {
	const markdown = [
		"# CLI reference",
		"",
		"The output of `khazad --help`, the contract of the CLI.",
		"",
		"```text",
		cliHelp.trimEnd(),
		"```",
		"",
	].join("\n");

	return { slug: "cli.html", title: "CLI reference", group: "Start", markdown, source: undefined };
}

function rulesIndexPage(summaries: readonly { id: string; summary: string }[]): Page {
	const rows = summaries.map(({ id, summary }) => `- [\`${id}\`](${id}.html): ${summary}`);
	const markdown = [
		"# Rules",
		"",
		"Every finding carries a `rule_id`. Its fiche is the page `rules/<rule_id>.html` of this site, so a finding links to its explanation by id.",
		"",
		"```text",
		"https://axelhamil.github.io/khazad/rules/<rule_id>.html",
		"```",
		"",
		"The same fiche is printed by `khazad rules <rule_id>`. A rule id is never renamed or removed within a `schemaVersion`, so these addresses stay valid.",
		"",
		...rows,
		"",
	].join("\n");

	return { slug: "rules/index.html", title: "Rules", group: "Rules", markdown, source: undefined };
}

function rulePages(root: string, ruleIds: readonly string[]): Collected {
	const present = ruleIds.filter((id) => existsSync(join(root, "docs", "rules", `${id}.md`)));
	const missing = ruleIds.filter((id) => !present.includes(id));
	const fiches = present.map((id) => ({ id, markdown: read(root, `docs/rules/${id}.md`) }));
	const summaries = fiches.map(({ id, markdown }) => ({ id, summary: parseFiche(markdown).summary ?? "" }));
	const pages = fiches.map(({ id, markdown }) => ({
		slug: `rules/${id}.html`,
		title: id,
		group: "Rules" as const,
		markdown,
		source: `docs/rules/${id}.md`,
	}));

	return {
		pages: [rulesIndexPage(summaries), ...pages],
		problems: missing.map((id) => `rule id ${id} has no page: docs/rules/${id}.md is missing`),
	};
}

function ticketPages(root: string): Page[] {
	return readdirSync(join(root, TICKETS_DIR))
		.filter((name) => name.endsWith(".md"))
		.sort()
		.map((name) => filePage(root, `${TICKETS_DIR}/${name}`, "Project", name));
}

/**
 * Every page of the site from the checkout `root`: the README as home, the root docs, `docs/`, the
 * generated CLI reference from `cliHelp`, one page per rule id of `ruleIds` and the roadmap with its
 * tickets. Pages in slug order; a rule id without a fiche is a problem, not a throw.
 */
export function collectPages(root: string, cliHelp: string, ruleIds: readonly string[]): Collected {
	const rules = rulePages(root, ruleIds);
	const pages = [
		filePage(root, "README.md", "Start", "khazad", "khazad"),
		cliPage(cliHelp),
		...ROOT_DOCS.map(({ path, group }) => filePage(root, path, group, path)),
		...DOCS.map((path) => filePage(root, path, "Project", path)),
		filePage(root, "docs/state.md", "Project", "State", "Project state"),
		filePage(root, "docs/plugins.md", "Start", "Plugins", "Plugins"),
		filePage(root, "docs/github-action.md", "Project", "GitHub Action", "GitHub Action"),
		filePage(root, "docs/demos.md", "Start", "Demos", "Demos"),
		filePage(root, ROADMAP, "Project", "Roadmap", "Roadmap"),
		...ticketPages(root),
		...rules.pages,
	];

	return { pages: pages.sort((a, b) => a.slug.localeCompare(b.slug)), problems: rules.problems };
}
