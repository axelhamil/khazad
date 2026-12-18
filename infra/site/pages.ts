import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseFiche } from "@packages/contract/rule-fiches";

/** One documentation page of the site: where it lands, how the nav shows it, and the markdown it renders. */
export interface Page {
	slug: string;
	title: string;
	group: "Start" | "Proof" | "Reference" | "Rules" | "Project";
	markdown: string;
	source: string | undefined;
}

/** The pages and the problems met while collecting them (a rule id with no fiche). */
export interface Collected {
	pages: Page[];
	problems: string[];
}

/** The sidebar groups, in order. */
export const GROUPS: readonly Page["group"][] = ["Start", "Proof", "Reference", "Rules", "Project"];

/** The pages of each sidebar group but Rules, in order (Rules lists every rule id). */
export const NAV_ORDER: Record<Exclude<Page["group"], "Rules">, readonly string[]> = {
	Start: ["guide.html", "demos.html", "plugins.html", "mcp.html", "cli.html", "security.html"],
	Proof: ["eval/real-app.html", "eval/agent-eval.html", "known-limitations.html"],
	Reference: ["thresholds.html", "seed.html", "state.html", "github-action.html"],
	Project: ["roadmap/index.html", "contributing.html", "releasing.html"],
};

const README = "README.md";
const GUIDE_INTRO =
	"Everything khazad does, each job shown on a real defect: the problem, the run, the measured fix. It is the README of the repository.";

const FILES: readonly { path: string; group: Page["group"]; title?: string }[] = [
	{ path: "SECURITY.md", group: "Start" },
	{ path: "docs/demos.md", group: "Start", title: "Demos" },
	{ path: "docs/plugins.md", group: "Start", title: "Plugins" },
	{ path: "docs/mcp.md", group: "Start", title: "MCP server" },
	{ path: "docs/eval/real-app.md", group: "Proof", title: "Real app eval" },
	{ path: "docs/eval/agent-eval.md", group: "Proof", title: "Agent eval" },
	{ path: "docs/known-limitations.md", group: "Proof" },
	{ path: "docs/thresholds.md", group: "Reference", title: "Finding thresholds" },
	{ path: "docs/seed.md", group: "Reference", title: "Realistic seed" },
	{ path: "docs/state.md", group: "Reference", title: "Project state" },
	{ path: "docs/github-action.md", group: "Reference", title: "GitHub Action" },
	{ path: "CONTRIBUTING.md", group: "Project" },
	{ path: "RELEASING.md", group: "Project" },
];

const ROADMAP = "docs/roadmap/ROADMAP.md";
const TICKETS_DIR = "docs/roadmap/tickets";

/** The output path of a repo markdown file: the README is the guide, `docs/rules/x.md` is `rules/x.html`. */
function slugOf(path: string): string {
	if (path === README) return "guide.html";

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

function filePage(root: string, path: string, group: Page["group"], title?: string): Page {
	const markdown = read(root, path);

	return { slug: slugOf(path), title: title ?? titleOf(markdown, path), group, markdown, source: path };
}

/** The README as the guide: its top (hero, badges, pitch), which the home page carries, gives way to a title. */
function guidePage(root: string): Page {
	const readme = read(root, README);
	const firstSection = readme.search(/^## /m);
	const sections = firstSection === -1 ? "" : readme.slice(firstSection);
	const markdown = `# Guide\n\n${GUIDE_INTRO}\n\n${sections}`;

	return { slug: slugOf(README), title: "Guide", group: "Start", markdown, source: README };
}

function cliPage(cliHelp: string): Page {
	const markdown = [
		"# CLI reference",
		"",
		"The output of `khazad --help`, the contract of the CLI: every command, option, finding threshold, verdict rule and exit code.",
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
		.map((name) => filePage(root, `${TICKETS_DIR}/${name}`, "Project"));
}

/**
 * Every documentation page of the site from the checkout `root`: the README as the guide, the root
 * docs, `docs/`, the generated CLI reference from `cliHelp`, one page per rule id of `ruleIds` and the
 * roadmap with its tickets. The home page is not one of them. Pages in slug order; a rule id without a
 * fiche is a problem, not a throw.
 */
export function collectPages(root: string, cliHelp: string, ruleIds: readonly string[]): Collected {
	const rules = rulePages(root, ruleIds);
	const pages = [
		guidePage(root),
		cliPage(cliHelp),
		...FILES.map(({ path, group, title }) => filePage(root, path, group, title)),
		filePage(root, ROADMAP, "Project", "Roadmap"),
		...ticketPages(root),
		...rules.pages,
	];

	return { pages: pages.sort((a, b) => a.slug.localeCompare(b.slug)), problems: rules.problems };
}
