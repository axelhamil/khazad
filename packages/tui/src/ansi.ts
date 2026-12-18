const ESC = String.fromCharCode(27);
const ESCAPE = `${ESC}[`;
const RESET = `${ESCAPE}0m`;
const SEQUENCE_SOURCE = `${ESC}\\[[0-9;?]*[A-Za-z]`;
const SEQUENCE = new RegExp(SEQUENCE_SOURCE, "g");
const TOKEN = new RegExp(`${SEQUENCE_SOURCE}|[\\s\\S]`, "gu");

/** A 24-bit color as `#RRGGBB`. */
export type Hex = `#${string}`;

/** Text attributes of one painted run. */
export interface Paint {
	fg?: Hex;
	bg?: Hex;
	bold?: boolean;
	dim?: boolean;
}

/** How colors are written: 24-bit when the terminal says so (COLORTERM), else the xterm 256 palette. */
export type ColorDepth = "truecolor" | "256";

/** Control sequences the live progress writes: back to column 0 and erase the line, cursor hide and show. */
export const CONTROL = {
	clearLine: `\r${ESCAPE}2K`,
	hideCursor: `${ESCAPE}?25l`,
	showCursor: `${ESCAPE}?25h`,
} as const;

/** Text without any ANSI control sequence. */
export function stripAnsi(text: string): string {
	return text.replace(SEQUENCE, "");
}

/** Columns the text takes once printed: code points of the text without its control sequences. */
export function visibleWidth(text: string): number {
	return Array.from(stripAnsi(text)).length;
}

/** Pads to `width` visible columns, on the right (left aligned) or on the left (right aligned). */
export function padVisible(text: string, width: number, align: "left" | "right"): string {
	const padding = " ".repeat(Math.max(0, width - visibleWidth(text)));

	return align === "left" ? `${text}${padding}` : `${padding}${text}`;
}

/**
 * Shortens to `width` visible columns with an ellipsis in the middle, so both ends stay readable (an index
 * DDL keeps its verb, its table and its columns). The cut lands between words when the text has spaces
 * (`CREATE INDEX … ON "public"."events" (a)`), so no half identifier sits next to the ellipsis; a text
 * without usable spaces is cut at the exact middle. A cut text loses its styling: the sequences are
 * stripped first so a cut never leaves a color open.
 */
export function fitVisible(text: string, width: number, ellipsis: string): string {
	if (visibleWidth(text) <= width) return text;

	const chars = Array.from(stripAnsi(text));

	return wordCut(chars, width, ellipsis) ?? middleCut(chars, width, ellipsis);
}

function middleCut(chars: string[], width: number, ellipsis: string): string {
	const kept = Math.max(0, width - 1);
	const head = Math.ceil(kept / 2);

	return `${chars.slice(0, head).join("")}${ellipsis}${chars.slice(chars.length - (kept - head)).join("")}`;
}

function wordCut(chars: string[], width: number, ellipsis: string): string | undefined {
	const headEnd = chars.lastIndexOf(" ", Math.ceil((width - 3) / 2));
	const budget = width - headEnd - 3;
	const tailStart = chars.indexOf(" ", chars.length - budget - 1) + 1;
	const tail = chars.length - tailStart;

	if (headEnd <= 0 || tailStart === 0 || tail > budget || tail < budget / 2) return undefined;

	return `${chars.slice(0, headEnd).join("")} ${ellipsis} ${chars.slice(tailStart).join("")}`;
}

/**
 * Cuts a line into lines of at most `width` visible columns, at the last space when there is one (a word
 * longer than the width is cut), keeping its colors: a color open at a cut is reset at the end of the line
 * and opened again on the next one.
 */
export function wrapVisible(text: string, width: number): string[] {
	const tokens = text.match(TOKEN) ?? [];
	const lines: string[] = [];
	const line = { text: "", columns: 0, active: "", space: -1, activeAtSpace: "" };

	for (const token of tokens) {
		if (token.startsWith(ESCAPE)) {
			line.active = token === RESET ? "" : token;
			line.text += token;
			continue;
		}

		if (line.columns === width) lines.push(breakLine(line));

		if (token === " ") {
			line.space = line.text.length;
			line.activeAtSpace = line.active;
		}

		line.text += token;
		line.columns += 1;
	}

	return [...lines, line.text];
}

interface OpenLine {
	text: string;
	columns: number;
	active: string;
	space: number;
	activeAtSpace: string;
}

function breakLine(line: OpenLine): string {
	const cut = line.space > 0 ? line.space : line.text.length;
	const reopen = line.space > 0 ? line.activeAtSpace : line.active;
	const head = line.text.slice(0, cut);
	const rest = `${reopen}${line.text.slice(line.space > 0 ? cut + 1 : cut)}`;

	line.text = rest;
	line.columns = visibleWidth(rest);
	line.space = -1;

	return reopen ? `${head}${RESET}` : head;
}

/**
 * The color `ratio` of the way from `from` to `to` (0 keeps `from`, 1 gives `to`): how a terminal without
 * transparency draws a fading trail or a highlight passing over text.
 */
export function blend(from: Hex, to: Hex, ratio: number): Hex {
	const start = channels(from);
	const end = channels(to);
	const weight = Math.max(0, Math.min(1, ratio));
	const mixed = start.map((value, index) => Math.round(value + ((end[index] ?? value) - value) * weight));

	return `#${mixed.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

/** Wraps `text` in the SGR sequences of `paint`, reset at the end; an empty paint or text returns it as is. */
export function paint(text: string, style: Paint, depth: ColorDepth): string {
	const codes = [
		...(style.bold ? ["1"] : []),
		...(style.dim ? ["2"] : []),
		...(style.fg ? [colorCode(style.fg, depth, 38)] : []),
		...(style.bg ? [colorCode(style.bg, depth, 48)] : []),
	];

	if (codes.length === 0 || text === "") return text;

	return `${ESCAPE}${codes.join(";")}m${text}${RESET}`;
}

function colorCode(hex: Hex, depth: ColorDepth, layer: 38 | 48): string {
	const [red, green, blue] = channels(hex);

	if (depth === "truecolor") return `${layer};2;${red};${green};${blue}`;

	return `${layer};5;${xterm256(red, green, blue)}`;
}

function channels(hex: Hex): [number, number, number] {
	const value = Number.parseInt(hex.slice(1), 16);

	return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

const CUBE_LEVELS = [0, 95, 135, 175, 215, 255];

function xterm256(red: number, green: number, blue: number): number {
	const cube = [red, green, blue].map(nearestLevel);
	const [r = 0, g = 0, b = 0] = cube;
	const cubeColor = [r, g, b].map((index) => CUBE_LEVELS[index] ?? 0);
	const gray = Math.min(23, Math.max(0, Math.round(((red + green + blue) / 3 - 8) / 10)));
	const grayLevel = 8 + gray * 10;
	const cubeDistance = distance([red, green, blue], cubeColor);
	const grayDistance = distance([red, green, blue], [grayLevel, grayLevel, grayLevel]);

	return grayDistance < cubeDistance ? 232 + gray : 16 + 36 * r + 6 * g + b;
}

function nearestLevel(channel: number): number {
	return CUBE_LEVELS.reduce(
		(best, level, index) => (Math.abs(level - channel) < Math.abs((CUBE_LEVELS[best] ?? 0) - channel) ? index : best),
		0,
	);
}

function distance(left: number[], right: number[]): number {
	return left.reduce((total, value, index) => total + (value - (right[index] ?? 0)) ** 2, 0);
}
