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
const VIDEO = "https://github.com/user-attachments/assets/f5d78c2e-cdbb-43c5-acae-58ffdb69cf2b";
const GUIDE_SECTIONS = [
	"Quick start",
	"Measure",
	"ORM code",
	"Indexes",
	"Health audit",
	"Security",
	"Migrations",
	"CI",
	"AI agents",
	"Autopilot",
]
	.map((title) => `## ${title}\n\ntext\n`)
	.join("\n");

function fiche(id: string): string {
	const sections = FICHE_HEADINGS.map((heading) => `## ${heading}\n\ntext of ${heading}\n`);

	return `# ${id}\n\nOne line of ${id}.\n\n${sections.join("\n")}`;
}

function pngHeader(width: number, height: number): Uint8Array {
	const png = new Uint8Array(33);
	const header = new DataView(png.buffer);

	png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
	header.setUint32(16, width);
	header.setUint32(20, height);

	return png;
}

async function seed(root: string, files: Record<string, string | Uint8Array>): Promise<void> {
	await Promise.all(
		Object.entries(files).map(async ([path, text]) => {
			await mkdir(dirname(join(root, path)), { recursive: true });
			await write(join(root, path), text);
		}),
	);
}

function baseFiles(readme: string): Record<string, string | Uint8Array> {
	return {
		"README.md": `${readme}\n\n${GUIDE_SECTIONS}`,
		"SECURITY.md": "# Security\n\n## Scope\n\ntext\n",
		"CONTRIBUTING.md": "# Contributing\n\ntext\n",
		"RELEASING.md": "# Releasing\n\ntext\n",
		LICENSE: "MIT",
		"docs/known-limitations.md": "# Known limitations\n\ntext\n",
		"docs/state.md": "# State\n\ntext\n",
		"docs/plugins.md": "# Plugins\n\ntext\n",
		"docs/mcp.md": "# MCP server\n\ntext\n",
		"docs/github-action.md": "# GitHub Action\n\ntext\n",
		"docs/demos.md": "# Demos\n\ntext\n",
		"docs/eval/real-app.md": "# Eval on a real app\n\n## Results\n\n[agent](agent-eval.md)\n",
		"docs/eval/agent-eval.md": "| query |\n| --- |\n| a |\n",
		"docs/thresholds.md": "# Finding thresholds\n\ntext\n",
		"docs/seed.md": "# Realistic seed\n\ntext\n",
		"docs/assets/hero-dark.svg": "<svg xmlns='http://www.w3.org/2000/svg'/>",
		"docs/assets/hero-light.svg": "<svg xmlns='http://www.w3.org/2000/svg'/>",
		"docs/assets/favicon.svg": "<svg xmlns='http://www.w3.org/2000/svg'/>",
		"docs/assets/demo.png": pngHeader(1920, 1080),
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
			"# khazad\n\n## Links\n\n[security](SECURITY.md#scope) [rule](docs/rules/alpha_rule.md)\n",
		);

		expect(problems).toEqual([]);
		expect(IDS.every((id) => files.has(`rules/${id}.html`))).toBe(true);
		expect(String(files.get("rules/index.html"))).toContain("rules/&lt;rule_id&gt;.html");
		expect(String(files.get("guide.html"))).toContain('href="security.html#scope"');
		expect(String(files.get("guide.html"))).toContain('href="rules/alpha_rule.html"');
	});

	test("makes the README the guide, without the top the home page carries", async () => {
		const { files } = await buildWith("guide", "# khazad\n\nThe hero pitch.\n\n## Why khazad\n\nThe argument.\n");
		const guide = String(files.get("guide.html"));

		expect(guide).toContain("The argument.");
		expect(guide).not.toContain("The hero pitch.");
	});

	test("builds a home page that plays the README's first video and counts the rules", async () => {
		const caption = '<sub>The <a href="docs/assets/demo.png">final frame</a>.</sub>';
		const { files, problems } = await buildWith("home", `# khazad\n\n${VIDEO}\n\n${caption}\n`);
		const home = String(files.get("index.html"));

		expect(problems).toEqual([]);
		expect(home).toContain(`<video src="${VIDEO}" poster="assets/demo.png" width="1920" height="1080"`);
		expect(home).toContain('<a href="rules/index.html">2 rules</a>');
		expect(home).toContain('<link rel="canonical" href="https://axelhamil.github.io/khazad/">');
	});

	test("the side menu lists every page but the tickets, so none is published out of reach", async () => {
		const { files } = await buildWith("menu", "# khazad\n");
		const menu = String(files.get("guide.html"));
		const pages = [...files.keys()].filter(
			(path) => path.endsWith(".html") && !/^(?:index|404)\.html$|^roadmap\/tickets\//.test(path),
		);

		expect(pages.filter((path) => !menu.includes(`href="${path}"`))).toEqual([]);
	});

	test("lists every page in the sitemap, the not found page aside", async () => {
		const { files } = await buildWith("sitemap", "# khazad\n");
		const sitemap = String(files.get("sitemap.xml"));

		expect(sitemap).toContain("<loc>https://axelhamil.github.io/khazad/</loc>");
		expect(sitemap).toContain("<loc>https://axelhamil.github.io/khazad/rules/alpha_rule.html</loc>");
		expect(sitemap).not.toContain("404.html");
		expect(files.has("404.html")).toBe(true);
	});

	test("copies the assets and rewrites image sources relative to the page", async () => {
		const { files } = await buildWith(
			"assets",
			'# khazad\n\n## Hero\n\n<img src="docs/assets/hero-light.svg" alt="x">\n',
		);

		expect(files.has("assets/hero-light.svg")).toBe(true);
		expect(String(files.get("guide.html"))).toContain('src="assets/hero-light.svg"');
	});

	test("plays a GitHub user attachment alone on its line as a video", async () => {
		const { files } = await buildWith("attachment", `# khazad\n\n## Demo\n\n${VIDEO}\n\nsee ${VIDEO}\n`);
		const html = String(files.get("guide.html"));

		expect(html).toContain(`<video src="${VIDEO}" controls preload="metadata"`);
		expect(html).toContain(`<p>see ${VIDEO}</p>`);
	});

	test("gives a command a copy button and marks the prompt and verdict of a transcript", async () => {
		const readme =
			"# khazad\n\n## Run\n\n```sh\nkhazad probe\n```\n\n```text\n$ khazad verify\nKEEP: wins on given\n```\n";
		const { files } = await buildWith("code", readme);
		const html = String(files.get("guide.html"));

		expect(html.match(/<button class="copy"/g)?.length).toBe(1);
		expect(html).toContain('<span class="cmd"><span class="prompt">$</span> khazad verify</span>');
		expect(html).toContain('<span class="keep">KEEP:</span> wins on given');
	});

	test("links a repo file that is not a page to its GitHub source", async () => {
		const { files, problems } = await buildWith("blob", "# khazad\n\n## License\n\n[license](LICENSE)\n");

		expect(problems).toEqual([]);
		expect(String(files.get("guide.html"))).toContain("https://github.com/axelhamil/khazad/blob/main/LICENSE");
	});

	test("reports a link to a file that exists nowhere", async () => {
		const { problems } = await buildWith("missing", "# khazad\n\n## Gone\n\n[gone](docs/nope.md)\n");

		expect(problems.some((problem) => problem.includes("guide.html") && problem.includes("docs/nope.md"))).toBe(true);
	});

	test("reports a link to an anchor that no heading carries", async () => {
		const { problems } = await buildWith("anchor", "# khazad\n\n## Gone\n\n[gone](SECURITY.md#no-such-heading)\n");

		expect(problems.some((problem) => problem.includes("no-such-heading"))).toBe(true);
	});

	test("reports a rule id without its page", async () => {
		const dir = join(root, "norule");

		await seed(dir, baseFiles("# khazad\n"));

		const { problems } = buildSite(dir, "help", [...IDS, "gamma_rule"]);

		expect(problems.some((problem) => problem.includes("gamma_rule"))).toBe(true);
	});

	test("is deterministic", async () => {
		const first = await buildWith("det", "# khazad\n\n## Links\n\n[security](SECURITY.md)\n");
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
