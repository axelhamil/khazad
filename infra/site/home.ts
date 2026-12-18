import { htmlDocument, REPO_URL, SITE_URL } from "./document.ts";
import { type FrameSize, videoFigure } from "./render.ts";
import { HOME_STYLE } from "./theme.ts";

/** A video of the README: its GitHub attachment URL and, when its caption links one, its poster and the poster's size. */
export interface Demo {
	video: string;
	poster: string | undefined;
	size: FrameSize | undefined;
}

/** What the home page takes from the repo: the demo of the README and the size of the rule catalog. */
export interface HomeFacts {
	demo: Demo | undefined;
	ruleCount: number;
}

const ATTACHMENT = /^https:\/\/github\.com\/user-attachments\/assets\/[0-9a-f-]+$/m;
const FRAME = /docs\/assets\/([\w.-]+\.png)/;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const IHDR = "IHDR";
const INSTALL = "npx khazad probe";
const TITLE = "khazad: measure PostgreSQL queries and indexes before they ship";
const DESCRIPTION =
	"Your AI agent's SQL, measured: khazad runs queries, indexes and Drizzle or Prisma code on a local PostgreSQL, keeps a fix only when buffers drop, and rolls back.";
const HERO_ALT =
	"khazad: the pillared hall of a dwarf kingdom drawn in fine lines, rows of pillars receding under ribbed vaults that branch like a B-tree index from root to leaves, a stair descending into the deep toward a doorway where a single lantern glows";

/**
 * The first GitHub video of the README, alone on its line: the demo the home page plays, with the
 * `docs/assets/*.png` its caption (the paragraph right after) links as its poster, sized from that
 * file among `assets` (keyed `assets/<name>`).
 */
export function demoOf(readme: string, assets: ReadonlyMap<string, Uint8Array>): Demo | undefined {
	const match = ATTACHMENT.exec(readme);

	if (!match) return undefined;

	const caption =
		readme
			.slice(match.index + match[0].length)
			.trimStart()
			.split(/\n\s*\n/)[0] ?? "";
	const frame = FRAME.exec(caption)?.[1];
	const poster = frame ? `assets/${frame}` : undefined;
	const png = poster ? assets.get(poster) : undefined;

	return { video: match[0], poster, size: png ? pngSize(png) : undefined };
}

function pngSize(png: Uint8Array): FrameSize | undefined {
	const signed = PNG_SIGNATURE.every((byte, index) => png[index] === byte);
	const chunk = new TextDecoder().decode(png.subarray(12, 16));

	if (!signed || chunk !== IHDR || png.length < 24) return undefined;

	const header = new DataView(png.buffer, png.byteOffset, png.byteLength);

	return { width: header.getUint32(16), height: header.getUint32(20) };
}

function install(): string {
	return `<div class="install"><code><span class="prompt" aria-hidden="true">$ </span>${INSTALL}</code><button class="copy" type="button" data-copy="${INSTALL}">Copy</button></div>`;
}

function hero(): string {
	return `<section class="hero" aria-labelledby="hero-title">
<p class="motto">Speak, friend, and EXPLAIN.</p>
<img class="art only-dark" src="assets/hero-dark.svg" width="1200" height="420" alt="${HERO_ALT}" fetchpriority="high">
<img class="art only-light" src="assets/hero-light.svg" width="1200" height="420" alt="${HERO_ALT}">
<h1 id="hero-title">Your AI agent's SQL,<br> measured before it ships.</h1>
<p class="lede">khazad runs your queries, indexes and Drizzle or Prisma code for real on a local PostgreSQL. It keeps a fix only when the plan reads fewer buffers for the same rows, then rolls everything back.</p>
${install()}
<p class="req">Needs Bun 1.4.4 or later and a local PostgreSQL 13 to 19 in <code>DATABASE_URL</code>.</p>
<ul class="links"><li><a href="guide.html#quick-start">Quick start</a></li><li><a href="demos.html">Demos</a></li><li><a href="${REPO_URL}">Source on GitHub</a></li></ul>
</section>`;
}

function proof(): string {
	const items = [
		{
			href: "eval/real-app.html",
			figure: "16/18",
			what: "defects found in a real open source SaaS app, against a set labeled by hand",
			source: "Real app eval",
		},
		{
			href: "eval/real-app.html#results",
			figure: "1",
			what: "false alarm on that app, kept on purpose and explained in the eval",
			source: "Results and misses",
		},
		{
			href: "guide.html#autopilot",
			figure: '9,864<span class="to" aria-label="to">→</span>14',
			what: "buffers read by its activity feed, before and after the index an agent proposed and khazad verified",
			source: "Autopilot on that app",
		},
		{
			href: "security.html",
			figure: "0",
			what: "commits: every unit of work ends in ROLLBACK, on a local database only",
			source: "Threat model",
		},
	];
	const cells = items.map(
		({ href, figure, what, source }) =>
			`<li><a href="${href}"><span class="figure">${figure}</span><span class="what">${what}</span><span class="src">${source}</span></a></li>`,
	);

	return `<section class="proof" aria-label="Measured results"><ul class="ledger">${cells.join("")}</ul></section>`;
}

function demo(facts: Demo | undefined): string {
	if (!facts) return "";

	return `<section class="demo" aria-labelledby="demo-title">
<div class="demo-head"><h2 id="demo-title">See it on real runs</h2><p>Every number on screen comes from a real khazad run. Pause, seek or go full screen. <a href="demos.html">All demos</a></p></div>
${videoFigure(facts.video, facts.poster, facts.size)}
</section>`;
}

function why(): string {
	return `<section class="section" aria-labelledby="why-title">
<header><h2 id="why-title">Agents guess. khazad measures.</h2>
<p>An agent sees <code>WHERE lower(email) = $1</code>, proposes an index on <code>users (name)</code> and says the query is faster. It reads well, and nobody ran it.</p>
<p>khazad builds the index in a transaction it rolls back, runs the query cold and warm, and decides on buffers, which do not drift between runs the way time does.</p></header>
<div>
<figure class="shot"><figcaption>The guess, checked</figcaption><div class="code term"><pre><code><span class="cmd"><span class="prompt">$</span> khazad verify --file fixtures/eval/defects/non-sargable.sql \\</span>
<span class="cmd">    --params '["user123456@example.com"]' \\</span>
<span class="cmd">    --index "CREATE INDEX ON users (name)"</span>
<span class="reject">REJECT:</span> no scenario drops shared hit + read by the compare keep rule</code></pre></div></figure>
<figure class="shot"><figcaption>The expression index, verified the same way: 10,080 buffers down to 4</figcaption><div class="code term"><pre><code><span class="cmd"><span class="prompt">$</span> khazad verify ... --index "CREATE INDEX ON users (lower(email))"</span>
<span class="keep">KEEP:</span> wins on given, no check failed on any scenario</code></pre></div></figure>
</div>
</section>`;
}

function steps(): string {
	return `<section class="section" aria-labelledby="steps-title">
<header><h2 id="steps-title">How it works</h2><p>The same three steps for one query, an ORM call or a whole workload.</p></header>
<ol class="steps">
<li><h3>Point it at a local database</h3><p>Set <code>DATABASE_URL</code> or pass <code>--url</code>. Production, staging and cloud hosts are refused, and no flag overrides that.</p></li>
<li><h3>Hand it the suspect</h3><p>A SQL file, a Drizzle or Prisma snippet, a migrations folder, or the top statements of <code>pg_stat_statements</code>.</p></li>
<li><h3>Read the verdict</h3><p>Keep or reject, decided by buffers, with the plan, the finding and its rule, and the fix in your schema's syntax. Everything it built is rolled back.</p></li>
</ol>
</section>`;
}

const JOBS: readonly { anchor: string; title: string; text: string; commands: string }[] = [
	{
		anchor: "measure",
		title: "Measure a query or a fix",
		text: "Cold and warm runs, buffers and plan, then keep or reject.",
		commands: "explain, compare, verify, investigate",
	},
	{
		anchor: "orm-code",
		title: "Read your ORM code",
		text: "The SQL Drizzle or Prisma really sends, and the N+1 that grows with the data, at its file and line.",
		commands: "drizzle, prisma",
	},
	{
		anchor: "indexes",
		title: "Find and prove indexes",
		text: "Candidates from the plan, screened by HypoPG, built and measured for real.",
		commands: "advise-index",
	},
	{
		anchor: "health-audit",
		title: "Audit database health",
		text: "Unused, duplicate and invalid indexes, foreign keys without one, bloat.",
		commands: "audit, statements",
	},
	{
		anchor: "security",
		title: "Check security",
		text: "Injection routes, filters that vanish, tenant and RLS gaps, drizzle-orm CVEs.",
		commands: "security",
	},
	{
		anchor: "migrations",
		title: "Lint migrations",
		text: "The lock each change takes, table rewrites and the safer SQL, with no database.",
		commands: "migrations lint",
	},
	{
		anchor: "ci",
		title: "Gate pull requests",
		text: "A GitHub Action, SARIF in code scanning, a PR comment, a baseline for old debt.",
		commands: "diff, baseline, report",
	},
	{
		anchor: "autopilot",
		title: "Run it on autopilot",
		text: "From the top statements to a verified report, resumable, and never applied for you.",
		commands: "autopilot",
	},
];

function jobs(ruleCount: number): string {
	const items = JOBS.map(
		({ anchor, title, text, commands }) =>
			`<li><a href="guide.html#${anchor}"><h3>${title}</h3><p>${text}</p><code>${commands}</code></a></li>`,
	);

	return `<section class="section" aria-labelledby="jobs-title">
<header><h2 id="jobs-title">What it checks</h2><p>Each job is shown in the guide on a real planted defect: the command, its output, the measured fix.</p><p>Every finding names its rule, and each of the <a href="rules/index.html">${ruleCount} rules</a> has a page that says why it fires and how to fix it.</p></header>
<ul class="grid">${items.join("")}</ul>
</section>`;
}

function agents(): string {
	return `<section class="section" aria-labelledby="agents-title">
<header><h2 id="agents-title">Works inside your agent</h2><p><code>sql-optimizer</code> measures and proposes. <code>sql-verifier</code> is read only and tries to break the proposal. The verdict stored is the verifier's.</p><p><a href="guide.html#ai-agents">Agents, commands and the MCP server</a></p></header>
<div>
<ul class="rows">
<li><span class="name">Claude Code</span><code>khazad install --harness claude</code></li>
<li><span class="name">Codex</span><code>khazad install --harness codex</code></li>
<li><span class="name">OpenCode</span><code>khazad install --harness opencode</code></li>
<li><span class="name">Any MCP client</span><span class="note">probe, investigate, advise-index, audit and rules, read only</span></li>
<li><span class="name">GitHub Actions</span><span class="note">SARIF, a PR comment, a baseline</span></li>
</ul>
<p class="after">Each install adds <code>/khazad-audit</code>, <code>/khazad-pr</code>, <code>/khazad-security</code>, <code>/khazad-slow</code> and <code>/khazad-autopilot</code> (skills named <code>$khazad-audit</code> and so on in Codex).</p>
</div>
</section>`;
}

function tagline(): string {
	return `<section class="tagline" aria-label="Principle"><p class="big">The agent proposes.<br> khazad disposes.</p><p>An LLM may suggest any index or rewrite. Only a measured keep ships, and the verdict stored is the one of the verifier that tried to break it.</p></section>`;
}

function safety(): string {
	return `<section class="section" aria-labelledby="safety-title">
<header><h2 id="safety-title">Leaves no trace</h2><p>khazad guards against accidents in good faith SQL and ORM code, not against adversarial input. <a href="security.html">The threat model</a> lists what is guaranteed and what is not.</p></header>
<ul class="rows facts">
<li><h3>Rollback only</h3><p>Every unit of work is <code>BEGIN ... ROLLBACK</code> on one reserved connection: seeds, candidate indexes and <code>--write</code> queries all vanish.</p></li>
<li><h3>Local only</h3><p>localhost, 127.0.0.0/8, <code>[::1]</code>, a unix socket or a compose service name. Production, staging and cloud hosts are refused, with no override flag.</p></li>
<li><h3>Honest limits</h3><p>Some effects outlive a rollback by PostgreSQL design: planner counters after <code>ANALYZE</code> or <code>CREATE INDEX</code>, <code>setval</code>, <code>dblink_exec</code>. They are written down, not hidden.</p></li>
</ul>
</section>`;
}

const FAQ: readonly { question: string; answer: string }[] = [
	{
		question: "Can khazad touch my production database?",
		answer:
			"No. It refuses any host that is not local and has no flag to override that, and every unit of work ends in ROLLBACK: khazad never commits.",
	},
	{
		question: "Do I need an AI agent to use it?",
		answer:
			"No. Every command runs by hand and prints text, JSON with <code>--json</code> or SARIF with <code>--sarif</code>. The agents and slash commands are an optional install.",
	},
	{
		question: "Which ORMs does it read?",
		answer:
			"Drizzle, from the builder or by running your code on a rolled back connection, and Prisma 6.16 or later through driver adapters. Plain SQL files work too.",
	},
	{
		question: "Which PostgreSQL versions?",
		answer:
			"13 to 19. HypoPG is optional: with it, <code>advise-index</code> screens candidates by hypothetical cost before building the best ones for real.",
	},
	{
		question: "How do I know the findings are right?",
		answer:
			'CI plants each defect next to a control that must stay quiet: 0 false alarm. On a real app, every night, 16 of 18 defects labeled by hand are found, with 1 false alarm. <a href="eval/real-app.html">The method and the misses</a>.',
	},
	{
		question: "Is it stable?",
		answer:
			"It is in 0.x: commands, options and the JSON contract may still change. Releases come from Conventional Commits through release-please, published to npm with provenance.",
	},
];

function faq(): string {
	const items = FAQ.map(({ question, answer }) => `<details><summary>${question}</summary><p>${answer}</p></details>`);

	return `<section class="section" aria-labelledby="faq-title">
<header><h2 id="faq-title">Questions</h2><p>The rest is in the <a href="guide.html">guide</a> and in <a href="cli.html"><code>khazad --help</code></a>, the contract of every command.</p></header>
<div class="faq">${items.join("")}</div>
</section>`;
}

function closing(): string {
	return `<section class="cta" aria-labelledby="cta-title"><h2 id="cta-title">Ask it about your slowest query.</h2>${install()}<ul class="links"><li><a href="guide.html#quick-start">Quick start</a></li><li><a href="guide.html">Read the guide</a></li><li><a href="cli.html">CLI reference</a></li></ul></section>`;
}

function jsonLd(): string {
	return JSON.stringify({
		"@context": "https://schema.org",
		"@graph": [
			{
				"@type": "WebSite",
				"@id": `${SITE_URL}#website`,
				url: SITE_URL,
				name: "khazad",
				description: DESCRIPTION,
				inLanguage: "en",
			},
			{
				"@type": "SoftwareApplication",
				"@id": `${SITE_URL}#software`,
				name: "khazad",
				url: SITE_URL,
				description: DESCRIPTION,
				applicationCategory: "DeveloperApplication",
				applicationSubCategory: "PostgreSQL query and index optimization",
				softwareRequirements: "Bun 1.4.4 or later, PostgreSQL 13 to 19",
				license: "https://opensource.org/licenses/MIT",
				isAccessibleForFree: true,
				offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
				downloadUrl: "https://www.npmjs.com/package/khazad",
				sameAs: [REPO_URL, "https://www.npmjs.com/package/khazad"],
				author: { "@type": "Person", name: "Axel Hamilcaro", url: "https://github.com/axelhamil" },
			},
		],
	});
}

/**
 * The home page: hero, proof figures with their sources, the README's demo video, the argument, how it
 * works, the jobs linked to the guide, agents, safety, questions and the install command again.
 */
export function homePage(facts: HomeFacts): string {
	const main = `<main id="content" class="home">
${hero()}
${proof()}
${demo(facts.demo)}
${why()}
${steps()}
${jobs(facts.ruleCount)}
${agents()}
${tagline()}
${safety()}
${faq()}
${closing()}
</main>`;

	return htmlDocument(
		{ slug: "index.html", title: TITLE, description: DESCRIPTION, style: HOME_STYLE, jsonLd: jsonLd() },
		main,
	);
}

/** The page GitHub Pages serves for an unknown path, at any depth: its links resolve from the site root (`<base>`). */
export function notFoundPage(): string {
	const main = `<main id="content" class="home"><section class="cta lost" aria-labelledby="lost-title"><p class="motto">The lantern does not reach this far.</p><h1 id="lost-title">No page here.</h1><p>The address may come from an older version of the docs. A rule fiche lives at <code>rules/&lt;rule_id&gt;.html</code>.</p><ul class="links"><li><a href="index.html">Home</a></li><li><a href="guide.html">Guide</a></li><li><a href="rules/index.html">Rules</a></li></ul></section></main>`;
	const meta = {
		slug: "404.html",
		title: "Page not found | khazad",
		description: DESCRIPTION,
		style: HOME_STYLE,
		base: SITE_URL,
	};

	return htmlDocument(meta, main);
}
