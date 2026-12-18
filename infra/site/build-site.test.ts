import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { FICHE_HEADINGS } from "@packages/contract/rule-fiches";
import { RULE_IDS } from "@packages/contract/rule-ids";
import { write } from "bun";
import { buildSite } from "./build-site.ts";
import { brokenLinks } from "./links.ts";

const REPO = join(import.meta.dir, "..", "..");
const IDS = ["alpha_rule", "beta_rule"];

function fiche(id: string): string {
	const sections = FICHE_HEADINGS.map((heading) => `## ${heading}\n\ntext of ${heading}\n`);

	return `# ${id}\n\nOne line of ${id}.\n\n${sections.join("\n")}`;
}

async function seed(root: string, files: Record<string, string>): Promise<void> {
	await Promise.all(
		Object.entries(files).map(async ([path, text]) => {
			await mkdir(dirname(join(root, path)), { recursive: true });
			await write(join(root, path), text);
		}),
	);
}

function baseFiles(readme: string): Record<string, string> {
	return {
		"README.md": readme,
		"SECURITY.md": "# Security\n\n## Scope\n\ntext\n",
		"CONTRIBUTING.md": "# Contributing\n\ntext\n",
		"RELEASING.md": "# Releasing\n\ntext\n",
		LICENSE: "MIT",
		"docs/known-limitations.md": "# Known limitations\n\ntext\n",
		"docs/state.md": "# State\n\ntext\n",
		"docs/plugins.md": "# Plugins\n\ntext\n",
		"docs/github-action.md": "# GitHub Action\n\ntext\n",
		"docs/demos.md": "# Demos\n\ntext\n",
		"docs/assets/hero-dark.svg": "<svg xmlns='http://www.w3.org/2000/svg'/>",
		"docs/assets/hero-light.svg": "<svg xmlns='http://www.w3.org/2000/svg'/>",
		"docs/roadmap/ROADMAP.md": "# Roadmap\n\n[ticket](tickets/KZD-99-x.md)\n",
		"docs/roadmap/tickets/KZD-99-x.md": "# KZD-99 x\n\n[back](../ROADMAP.md)\n",
		...Object.fromEntries(IDS.map((id) => [`docs/rules/${id}.md`, fiche(id)])),
	};
}

let root = "";

beforeAll(async () => {
	root = await mkdtemp(join(tmpdir(), "khazad-site-"));
});

afterAll(async () => {
	await rm(root, { recursive: true, force: true });
});

async function buildWith(name: string, readme: string) {
	const dir = join(root, name);

	await seed(dir, baseFiles(readme));

	return buildSite(dir, "khazad: help text", IDS);
}

describe("buildSite", () => {
	test("emits one page per rule id, addressable by rule id, plus the rule index", async () => {
		const { files, problems } = await buildWith(
			"ok",
			"# khazad\n\n[security](SECURITY.md#scope) [rule](docs/rules/alpha_rule.md)\n",
		);

		expect(problems).toEqual([]);
		expect(IDS.every((id) => files.has(`rules/${id}.html`))).toBe(true);
		expect(String(files.get("rules/index.html"))).toContain("rules/&lt;rule_id&gt;.html");
		expect(String(files.get("index.html"))).toContain('href="security.html#scope"');
		expect(String(files.get("index.html"))).toContain('href="rules/alpha_rule.html"');
	});

	test("copies the assets and rewrites image sources relative to the page", async () => {
		const { files } = await buildWith("assets", '# khazad\n\n<img src="docs/assets/hero-light.svg" alt="x">\n');

		expect(files.has("assets/hero-light.svg")).toBe(true);
		expect(String(files.get("index.html"))).toContain('src="assets/hero-light.svg"');
	});

	test("plays a GitHub user attachment alone on its line as a video", async () => {
		const url = "https://github.com/user-attachments/assets/f5d78c2e-cdbb-43c5-acae-58ffdb69cf2b";
		const { files } = await buildWith("attachment", `# khazad\n\n${url}\n\nsee ${url}\n`);
		const html = String(files.get("index.html"));

		expect(html).toContain(`<video src="${url}" controls preload="metadata" width="100%"></video>`);
		expect(html).toContain(`<p>see ${url}</p>`);
	});

	test("links a repo file that is not a page to its GitHub source", async () => {
		const { files, problems } = await buildWith("blob", "# khazad\n\n[license](LICENSE)\n");

		expect(problems).toEqual([]);
		expect(String(files.get("index.html"))).toContain("https://github.com/axelhamil/khazad/blob/main/LICENSE");
	});

	test("reports a link to a file that exists nowhere", async () => {
		const { problems } = await buildWith("missing", "# khazad\n\n[gone](docs/nope.md)\n");

		expect(problems.some((problem) => problem.includes("index.html") && problem.includes("docs/nope.md"))).toBe(true);
	});

	test("reports a link to an anchor that no heading carries", async () => {
		const { problems } = await buildWith("anchor", "# khazad\n\n[gone](SECURITY.md#no-such-heading)\n");

		expect(problems.some((problem) => problem.includes("no-such-heading"))).toBe(true);
	});

	test("reports a rule id without its page", async () => {
		const dir = join(root, "norule");

		await seed(dir, baseFiles("# khazad\n"));

		const { problems } = buildSite(dir, "help", [...IDS, "gamma_rule"]);

		expect(problems.some((problem) => problem.includes("gamma_rule"))).toBe(true);
	});

	test("is deterministic", async () => {
		const first = await buildWith("det", "# khazad\n\n[security](SECURITY.md)\n");
		const second = buildSite(join(root, "det"), "khazad: help text", IDS);

		expect([...second.files.entries()]).toEqual([...first.files.entries()]);
	});
});

describe("brokenLinks", () => {
	const pages = new Map([
		[
			"index.html",
			'<h1 id="top">a</h1><a href="other.html#part">x</a><a href="https://example.com">e</a><a href="#top">t</a>',
		],
		["other.html", '<h2 id="part">p</h2>'],
	]);

	test("passes valid page, anchor, external and same page links", () => {
		expect(brokenLinks(pages)).toEqual([]);
	});

	test("fails on a seeded broken link", () => {
		const seeded = new Map(pages).set("index.html", '<a href="missing.html">x</a>');

		expect(brokenLinks(seeded)).toEqual(["index.html: href missing.html points to no page"]);
	});

	test("fails on a seeded broken anchor", () => {
		const seeded = new Map(pages).set("index.html", '<a href="other.html#nope">x</a>');

		expect(brokenLinks(seeded)).toEqual(["index.html: href other.html#nope has no anchor nope in other.html"]);
	});
});

describe("the real site", () => {
	test("has one page per RULE_IDS entry and no broken link", () => {
		const { files, problems } = buildSite(REPO, "khazad: help text", RULE_IDS);
		const rulePages = [...files.keys()].filter((path) => path.startsWith("rules/") && path !== "rules/index.html");

		expect(problems).toEqual([]);
		expect(rulePages.length).toBe(RULE_IDS.length);
	});
});
