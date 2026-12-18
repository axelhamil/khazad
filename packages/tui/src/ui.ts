import { type Hex, type Paint, padVisible, paint, visibleWidth, wrapVisible } from "./ansi.ts";
import { plainTable, styledTable } from "./table.ts";
import type { Terminal } from "./terminal.ts";
import { type Glyphs, glyphsFor, PALETTE } from "./theme.ts";

/** What a piece of text means, which decides its color: none of them changes the plain text. */
export type Tone = "strong" | "muted" | "faint" | "accent" | "good" | "bad" | "warn";

/** A verdict decision of compare, drizzle and advise-index. */
export type Decision = "keep" | "keep (time only)" | "reject" | "reject (noise)";

/** Severity of a finding, the SARIF level of its rule. */
export type Severity = "error" | "warning" | "note";

/** One finding to list: `label` is the rule (and scenario), `detail` the node and numbers, `hint` the advice. */
export interface FindingItem {
	severity: Severity;
	label: string;
	detail: string;
	hint: string;
}

/** One metric before and after a change, drawn as two bars (lower is better). */
export interface DeltaBar {
	label: string;
	before: number;
	after: number;
	beforeText: string;
	afterText: string;
	change: string;
}

/** The connection a run used, shown above the command output. */
export interface ConnectionLine {
	url: string;
	source: string;
	version: string;
}

/**
 * How human output is drawn. Every renderer builds its text through one `Ui`, so the same code gives the
 * plain text (pipes, files, CI, agents: byte for byte what khazad always printed) or the styled one
 * (a color terminal). Contract: once its ANSI sequences are stripped, a styled call keeps the words of
 * the plain one; `deltaBars` and `recap` alone add lines, and only when styled: the plain text has none.
 */
export interface Ui {
	readonly styled: boolean;
	tone(text: string, tone: Tone): string;
	field(label: string, value: string): string;
	section(title: string, body: string): string;
	table(header: string[], rows: string[][]): string;
	box(body: string): string;
	plan(text: string): string;
	decision(decision: Decision): string;
	badge(decision: Decision): string;
	verdict(decision: Decision, reason: string): string;
	change(text: string): string;
	findings(items: FindingItem[]): string;
	deltaBars(bars: DeltaBar[]): string;
	recap(line: string): string;
	connection(line: ConnectionLine): string;
	help(text: string): string;
}

/** The plain `Ui`: today's text, no escape sequence, the same on every terminal. */
export const plainUi: Ui = {
	styled: false,
	tone: (text) => text,
	field: (label, value) => `${label}: ${value}`,
	section: (title, body) => `\n## ${title}\n${body}`,
	table: plainTable,
	box: (body) => body,
	plan: (text) => text,
	decision: (decision) => decision,
	badge: (decision) => decision.toUpperCase(),
	verdict: (decision, reason) => `${decision.toUpperCase()}: ${reason}`,
	change: (text) => text,
	findings: (items) => items.map((item) => `- ${item.label}: ${item.detail}\n  ${item.hint}`).join("\n"),
	deltaBars: () => "",
	recap: () => "",
	connection: (line) => `db: ${line.url} (from ${line.source}) · PostgreSQL ${line.version}`,
	help: (text) => text,
};

const TONES: Record<Tone, Paint> = {
	strong: { fg: PALETTE.frost, bold: true },
	muted: { fg: PALETTE.slate },
	faint: { fg: PALETTE.deep },
	accent: { fg: PALETTE.amber },
	good: { fg: PALETTE.green },
	bad: { fg: PALETTE.red },
	warn: { fg: PALETTE.amber },
};

const DECISION_COLOR: Record<Decision, Hex> = {
	keep: PALETTE.green,
	"keep (time only)": PALETTE.amber,
	reject: PALETTE.red,
	"reject (noise)": PALETTE.red,
};

const SEVERITIES: { severity: Severity; title: string; color: Hex }[] = [
	{ severity: "error", title: "errors", color: PALETTE.red },
	{ severity: "warning", title: "warnings", color: PALETTE.amber },
	{ severity: "note", title: "notes", color: PALETTE.slate },
];

const BAR_WIDTH = 28;
const FIELD_LABEL = 9;

/** The styled `Ui` of a color terminal: palette from the README hero, layout fitted to `terminal.width`. */
export function richUi(terminal: Terminal): Ui {
	const glyphs = glyphsFor(terminal.unicode);
	const ink = (text: string, style: Paint) => paint(text, style, terminal.depth);
	const tone = (text: string, name: Tone) => ink(text, TONES[name]);

	return {
		styled: true,
		tone,
		field: (label, value) => field(label, value, terminal.width, tone),
		section: (title, body) => `\n${heading(title, terminal.width, glyphs, tone)}\n${body}`,
		table: (header, rows) =>
			styledTable(header, rows, terminal.width, {
				header: (text) => tone(text, "muted"),
				label: (text) => tone(text, "muted"),
				lead: (text) => tone(text, "strong"),
				ellipsis: glyphs.ellipsis,
			}),
		box: (body) => box(body, terminal.width, glyphs, tone),
		plan: (text) => planText(text, terminal.width, tone),
		decision: (decision) => ink(decision, { fg: DECISION_COLOR[decision], bold: true }),
		badge: (decision) => badge(decision, ink),
		verdict: (decision, reason) => `${padVisible(badge(decision, ink), FIELD_LABEL, "left")}  ${reason}`,
		change: (text) => changeTone(text, tone),
		findings: (items) => findingGroups(items, terminal.width, { glyphs, ink, tone }),
		deltaBars: (bars) => deltaBars(bars, glyphs, ink, tone),
		recap: (line) => `\n\n${tone(glyphs.marker, "accent")} ${line}`,
		connection: (line) =>
			`${tone(glyphs.marker, "accent")} ${tone(line.url, "strong")}  ${tone(`from ${line.source}`, "muted")}  ${tone(`PostgreSQL ${shortVersion(line.version)}`, "muted")}`,
		help: (text) => helpText(text, terminal.width, tone),
	};
}

function heading(title: string, width: number, glyphs: Glyphs, tone: (text: string, name: Tone) => string): string {
	const rule = glyphs.rule.repeat(Math.max(2, width - visibleWidth(title) - 3));

	return `${tone(glyphs.rule, "faint")} ${tone(title, "strong")} ${tone(rule, "faint")}`;
}

function box(body: string, width: number, glyphs: Glyphs, tone: (text: string, name: Tone) => string): string {
	const lines = body.split("\n").flatMap((line) => wrapVisible(line, width - 4));
	const inner = Math.max(...lines.map(visibleWidth));
	const { topLeft, topRight, bottomLeft, bottomRight, horizontal, vertical } = glyphs.box;
	const side = tone(vertical, "faint");
	const edge = (left: string, right: string) => tone(`${left}${horizontal.repeat(inner + 2)}${right}`, "faint");

	return [
		edge(topLeft, topRight),
		...lines.map((line) => `${side} ${padVisible(line, inner, "left")} ${side}`),
		edge(bottomLeft, bottomRight),
	].join("\n");
}

function field(label: string, value: string, width: number, tone: (text: string, name: Tone) => string): string {
	const indent = Math.max(FIELD_LABEL, visibleWidth(label)) + 2;
	const [first = "", ...rest] = wrapVisible(value, Math.max(20, width - indent));
	const hanging = rest.map((line) => `${" ".repeat(indent)}${line}`);

	return [`${padVisible(tone(label, "muted"), indent - 2, "left")}  ${first}`, ...hanging].join("\n");
}

const PLAN_NODE = /^(\s*(?:->\s+)?)([A-Z][\w ]*?(?: on \S+| using \S+(?: on \S+)?)?)(\s{2}\(cost=.*)$/;

function planText(text: string, width: number, tone: (text: string, name: Tone) => string): string {
	return text
		.split("\n")
		.flatMap((line) => hang(planLine(line, tone), width, leadingSpaces(line) + 4))
		.join("\n");
}

function planLine(line: string, tone: (text: string, name: Tone) => string): string {
	const node = PLAN_NODE.exec(line);

	if (!node) return tone(line, "muted");

	return `${tone(node[1] ?? "", "faint")}${tone(node[2] ?? "", "strong")}${tone(node[3] ?? "", "muted")}`;
}

function hang(line: string, width: number, indent: number): string[] {
	const [first = "", ...rest] = wrapVisible(line, width);

	if (rest.length === 0) return [first];

	const tail = wrapVisible(rest.join(" "), Math.max(20, width - indent));

	return [first, ...tail.map((part) => `${" ".repeat(indent)}${part}`)];
}

function badge(decision: Decision, ink: (text: string, style: Paint) => string): string {
	return ink(` ${decision.toUpperCase()} `, { fg: PALETTE.ink, bg: DECISION_COLOR[decision], bold: true });
}

function changeTone(text: string, tone: (text: string, name: Tone) => string): string {
	if (text.startsWith("-")) return tone(text, "good");

	if (text.startsWith("+") || text === "new" || text === "DIFFERENT") return tone(text, "bad");

	return tone(text, "muted");
}

interface Pens {
	glyphs: Glyphs;
	ink: (text: string, style: Paint) => string;
	tone: (text: string, name: Tone) => string;
}

function findingGroups(items: FindingItem[], width: number, { glyphs, ink, tone }: Pens): string {
	return SEVERITIES.flatMap(({ severity, title, color }) => {
		const group = items.filter((item) => item.severity === severity);

		if (group.length === 0) return [];

		const entries = group.flatMap((item) => [
			...hang(
				`${ink(glyphs.bullet, { fg: color })} ${tone(item.label, "strong")}  ${tone(item.detail, "muted")}`,
				width,
				2,
			),
			...hang(`  ${item.hint}`, width, 2),
		]);

		return [ink(`${title} (${group.length})`, { fg: color, bold: true }), ...entries];
	}).join("\n");
}

function deltaBars(
	bars: DeltaBar[],
	glyphs: Glyphs,
	ink: (text: string, style: Paint) => string,
	tone: (text: string, name: Tone) => string,
): string {
	const labelWidth = Math.max(...bars.map((bar) => visibleWidth(bar.label)));
	const valueWidth = Math.max(...bars.flatMap((bar) => [visibleWidth(bar.beforeText), visibleWidth(bar.afterText)]));
	const lines = bars.flatMap((bar) => {
		const scale = Math.max(bar.before, bar.after, 1);
		const afterColor = bar.after <= bar.before ? PALETTE.green : PALETTE.red;
		const row = (label: string, side: string, value: number, text: string, color: Hex, tail: string) =>
			`${padVisible(tone(label, "strong"), labelWidth, "left")}  ${tone(side, "muted")}  ${ink(barOf(value / scale, glyphs), { fg: color })}  ${padVisible(text, valueWidth, "right")}${tail}`;

		return [
			row(bar.label, "before", bar.before, bar.beforeText, PALETTE.slate, ""),
			row("", "after ", bar.after, bar.afterText, afterColor, `  ${changeTone(bar.change, tone)}`),
		];
	});

	return bars.length === 0 ? "" : `\n\n${lines.join("\n")}`;
}

function barOf(ratio: number, glyphs: Glyphs): string {
	const eighths = Math.round(Math.max(0, Math.min(1, ratio)) * BAR_WIDTH * 8);
	const full = Math.floor(eighths / 8);
	const partial = glyphs.partial.length > 1 ? (glyphs.partial[eighths % 8] ?? "") : "";
	const drawn = `${glyphs.bar.repeat(full)}${partial}`;
	const visible = drawn === "" && ratio > 0 ? (glyphs.partial[1] ?? glyphs.bar) : drawn;

	return padVisible(visible, BAR_WIDTH, "left");
}

function shortVersion(version: string): string {
	return version.replace(/\s*\(.*\)$/, "");
}

const HELP_FLAG = /^( {2})(-[^ ].*?|[a-z][\w-]*(?: [^ ]+)?)( {2,})(.*)$/;

function helpText(text: string, width: number, tone: (text: string, name: Tone) => string): string {
	return text
		.split("\n")
		.flatMap((source) => {
			const [first = "", ...rest] = hanging(source, width);
			const usage = source.startsWith("khazad ");

			return [helpLine(first, tone), ...rest.map((line) => (usage ? tone(line, "strong") : line))];
		})
		.join("\n");
}

function hanging(line: string, width: number): string[] {
	if (line.length <= width) return [line];

	const flag = HELP_FLAG.exec(line);
	const indent = flag ? (flag[1] ?? "").length + (flag[2] ?? "").length + (flag[3] ?? "").length : leadingSpaces(line);

	return hang(line, width, indent);
}

function leadingSpaces(line: string): number {
	return line.length - line.trimStart().length;
}

function helpLine(line: string, tone: (text: string, name: Tone) => string): string {
	if (line.startsWith("khazad: ")) return `${tone("khazad", "accent")}${tone(line.slice(6), "muted")}`;

	if (line.startsWith("khazad ")) return `${tone("khazad", "accent")} ${tone(line.slice(7), "strong")}`;

	if (/^[A-Z][\w ]*:$/.test(line)) return tone(line, "strong");

	const flag = HELP_FLAG.exec(line);

	if (flag) return `${flag[1]}${tone(flag[2] ?? "", "strong")}${flag[3]}${flag[4]}`;

	if (/^ {2}\S/.test(line) && !line.startsWith("  -")) return tone(line, "muted");

	return line;
}
