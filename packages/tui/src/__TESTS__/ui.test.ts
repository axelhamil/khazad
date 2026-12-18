import { describe, expect, test } from "bun:test";
import { fitVisible, stripAnsi, visibleWidth } from "../ansi.ts";
import type { Terminal } from "../terminal.ts";
import { type FindingItem, plainUi, richUi } from "../ui.ts";

const COLOR: Terminal = { color: true, animate: true, motion: true, unicode: true, depth: "256", width: 80 };
const ASCII: Terminal = { ...COLOR, unicode: false };
const ESC = "\u001b[";
const HEADER = ["metric", "before", "after", "delta"];
const ROWS = [
	["execution (median)", "4.120 ms", "0.031 ms", "-99.2 %"],
	["buffers hit+read", "1,112", "23", "-97.9 %"],
	["rows", "20", "20", "same"],
];
const FINDINGS: FindingItem[] = [
	{ severity: "warning", label: "estimate_off", detail: "Index Scan [0.0] factor=10", hint: "stale stats" },
	{
		severity: "error",
		label: "seq_scan_selective_filter",
		detail: "Seq Scan on events pages=1112",
		hint: "add an index",
	},
];

describe("plainUi: the text khazad always printed", () => {
	test("section and table keep their historical layout", () => {
		expect(plainUi.section("Verdict", "body")).toBe("\n## Verdict\nbody");
		expect(
			plainUi.table(
				["a", "bb"],
				[
					["xxx", "y"],
					["z", ""],
				],
			),
		).toBe("a    bb\nxxx  y\nz");
	});

	test("verdicts, findings and the connection line read as before, with no escape sequence", () => {
		const text = [
			plainUi.verdict("keep (time only)", "time -40 %"),
			plainUi.findings(FINDINGS),
			plainUi.connection({ url: "postgres://u:***@127.0.0.1:5432/db", source: "--url", version: "18.1 (Debian)" }),
			plainUi.deltaBars([{ label: "buffers", before: 2, after: 1, beforeText: "2", afterText: "1", change: "-50 %" }]),
		].join("\n");

		expect(text).toBe(
			[
				"KEEP (TIME ONLY): time -40 %",
				"- estimate_off: Index Scan [0.0] factor=10\n  stale stats",
				"- seq_scan_selective_filter: Seq Scan on events pages=1112\n  add an index",
				"db: postgres://u:***@127.0.0.1:5432/db (from --url) · PostgreSQL 18.1 (Debian)",
				"",
			].join("\n"),
		);
	});
});

describe("richUi on a color terminal", () => {
	const ui = richUi(COLOR);

	test("a before/after table: numbers right aligned, header muted, deltas colored by direction", () => {
		const table = ui.table(
			HEADER,
			ROWS.map(([metric = "", before = "", after = "", delta = ""]) => [metric, before, after, ui.change(delta)]),
		);

		expect(stripAnsi(table)).toMatchSnapshot("stripped");
		expect(table).toMatchSnapshot("raw");
		expect(table).toContain(`${ESC}38;5;`);
	});

	test("verdict badges: KEEP green, REJECT red, keep (time only) amber, on a dark ink", () => {
		const badges = (["keep", "reject", "keep (time only)"] as const).map((decision) => ui.verdict(decision, "why"));

		expect(badges.map(stripAnsi)).toEqual(["          KEEP   why", "        REJECT   why", " KEEP (TIME ONLY)   why"]);
		expect(badges).toMatchSnapshot("raw");
		expect(new Set(badges.map((badge) => badge.slice(0, 40))).size).toBe(3);
	});

	test("findings grouped by severity, errors first", () => {
		const text = stripAnsi(ui.findings(FINDINGS));

		expect(text.indexOf("errors (1)")).toBeLessThan(text.indexOf("warnings (1)"));
		expect(text).toMatchSnapshot("stripped");
	});

	test("buffer deltas as two bars, the after bar shorter when the candidate reads less", () => {
		const bars = ui.deltaBars([
			{ label: "buffers", before: 1112, after: 23, beforeText: "1,112", afterText: "23", change: "-97.9 %" },
		]);
		const [, before = "", after = ""] = stripAnsi(bars).split("\n").slice(1);

		expect(before.split("█").length).toBeGreaterThan(after.split("█").length);
		expect(stripAnsi(bars)).toMatchSnapshot("stripped");
	});

	test("a section heading, a box and the help keep every word of the plain text", () => {
		const help = "khazad explain --file q.sql\n  measure one query\n  --runs N   runs\nGlobal options:";

		expect(stripAnsi(ui.section("Verdict", "x"))).toBe("\nVerdict\nx");
		expect(stripAnsi(ui.box("KEEP  why\nrule  r"))).toMatchSnapshot("stripped");
		expect(stripAnsi(ui.help(help))).toBe(help);
	});

	test("a table too wide for 80 columns is cut, then stacked: no line wider than the terminal", () => {
		const long = "x".repeat(120);
		const cut = stripAnsi(ui.table(["index", "verdict"], [[long, "keep"]]));
		const wide = Array.from({ length: 9 }, (_, column) => `column ${column} title`);
		const stacked = stripAnsi(ui.table(wide, [wide.map((title) => `${title} value`)]));

		for (const line of [...cut.split("\n"), ...stacked.split("\n")]) expect(visibleWidth(line)).toBeLessThanOrEqual(80);

		expect(cut).toContain("…");
		expect(stacked.split("\n")).toHaveLength(9);
	});

	test("ASCII fallback: no box drawing, block or braille glyph", () => {
		const ascii = richUi(ASCII);
		const text = [
			ascii.section("Verdict", ascii.box("x")),
			ascii.findings(FINDINGS),
			ascii.deltaBars([{ label: "b", before: 9, after: 3, beforeText: "9", afterText: "3", change: "-66 %" }]),
		].join("\n");

		expect(stripAnsi(text)).not.toMatch(/[^\x20-\x7e\n]/);
	});
});

describe("a calm layout: one label gutter, no rule, no frame", () => {
	const ui = richUi({ ...COLOR, width: 60 });
	const column = (line: string, word: string) => stripAnsi(line).indexOf(word);

	test("field labels and the verdict badge share one right aligned gutter, whatever the label length", () => {
		const lines = [
			ui.field("query", "SELECT 1"),
			ui.field("candidate index", "CREATE INDEX ON t (a)"),
			ui.verdict("keep", "buffers -99 %"),
		];

		expect(column(lines[0] ?? "", "SELECT")).toBe(column(lines[1] ?? "", "CREATE"));
		expect(column(lines[2] ?? "", "buffers")).toBe(column(lines[0] ?? "", "SELECT"));
		expect(stripAnsi(lines[0] ?? "")).toMatch(/^ +query {2}SELECT 1$/);
	});

	test("a section is its bold title over a body wrapped at spaces to the width, without a rule", () => {
		const note = `write_cost ${"index maintenance measured on events ".repeat(4)}`.trim();
		const text = stripAnsi(ui.section("Checks", note));
		const lines = text.split("\n");

		expect(lines.slice(0, 2)).toEqual(["", "Checks"]);
		expect(text).not.toContain("─");

		for (const line of lines) expect(visibleWidth(line)).toBeLessThanOrEqual(60);

		expect(lines.slice(2).join(" ").replace(/ +/g, " ")).toBe(note);
	});

	test("a box draws no frame: its body wrapped at spaces to the width", () => {
		const body = `KEEP  why\n${"long words ".repeat(10).trim()}`;
		const box = stripAnsi(ui.box(body));

		expect(box).not.toMatch(/[╭╮╰╯│─]/);
		expect(box.replace(/\n +/g, " ")).toBe(body.replace("\n", " ").replace("why long", "why\nlong"));

		for (const line of box.split("\n")) expect(visibleWidth(line)).toBeLessThanOrEqual(60);
	});

	test("a long DDL cell is cut at word boundaries: no half identifier next to the ellipsis", () => {
		const ddl = 'CREATE INDEX "khazad_adv_events_created_at_desc" ON "public"."events" ("created_at" DESC)';
		const cut = fitVisible(ddl, 60, "…");

		expect(visibleWidth(cut)).toBeLessThanOrEqual(60);
		expect(cut).toBe('CREATE INDEX … ON "public"."events" ("created_at" DESC)');
		expect(fitVisible("x".repeat(80), 20, "…")).toBe(`${"x".repeat(10)}…${"x".repeat(9)}`);
	});
});

describe("wrapping on a narrow terminal", () => {
	const ui = richUi({ ...COLOR, width: 40 });

	test("a long field wraps at spaces under its value, a long box line wraps to the width", () => {
		const field = stripAnsi(ui.field("query", "SELECT id, created_at FROM events WHERE tenant_id = 8 LIMIT 20"));
		const box = stripAnsi(ui.box(ui.tone(`CREATE INDEX "${"x".repeat(50)}" ON events (a)`, "accent")));

		expect(field).toBe(
			"          query  SELECT id, created_at\n                 FROM events WHERE\n                 tenant_id = 8 LIMIT 20",
		);

		for (const line of box.split("\n")) expect(visibleWidth(line)).toBeLessThanOrEqual(40);

		expect(box.replace(/\n +/g, "")).toContain(`"${"x".repeat(50)}"`);

		expect(box).toMatchSnapshot("stripped");
	});
});
