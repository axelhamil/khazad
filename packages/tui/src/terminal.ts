import type { ColorDepth } from "./ansi.ts";

/** The part of a process stream khazad reads and writes: `process.stdout` and `process.stderr` fit it. */
export interface OutputStream {
	isTTY?: boolean;
	columns?: number;
	write(text: string): unknown;
}

/** Environment variables, as `process.env`. */
export type Environment = Record<string, string | undefined>;

/**
 * What the terminal allows, decided once per run by `detectTerminal`: colors on stdout, live progress on
 * stderr, its motion (a still marker under reduced motion), Unicode glyphs or their ASCII fallback, color depth,
 * and the layout width in columns.
 */
export interface Terminal {
	color: boolean;
	animate: boolean;
	motion: boolean;
	unicode: boolean;
	depth: ColorDepth;
	width: number;
}

const MIN_WIDTH = 40;
const MAX_WIDTH = 120;
const DEFAULT_WIDTH = 80;

/** No color, no animation: what a pipe, a file, CI and the tests get. */
export const PLAIN_TERMINAL: Terminal = {
	color: false,
	animate: false,
	motion: false,
	unicode: true,
	depth: "256",
	width: DEFAULT_WIDTH,
};

/**
 * The one place that decides styling. Colors on stdout when it is a TTY, not CI, `NO_COLOR` unset or
 * empty (any other value disables) and `TERM` not `dumb`; `FORCE_COLOR` (any value but `0` or `false`) forces them on, even when piped,
 * and `FORCE_COLOR=0` forces them off. Animation (live progress) on stderr under the same rules, never
 * forced: a forced color run in a log keeps no spinner frames. Motion (the scanner and the label shimmer) goes
 * with the animation unless `KHAZAD_REDUCED_MOTION` is set (any value but `0` or `false`). Unicode glyphs when the locale (`LC_ALL`,
 * `LC_CTYPE`, `LANG`) names UTF-8, or in Windows Terminal; else ASCII. Width from stdout's columns
 * (else `COLUMNS`, else 80), kept between 40 and 120 so a layout stays readable.
 */
export function detectTerminal(env: Environment, stdout: OutputStream, stderr: OutputStream): Terminal {
	const blocked = present(env.NO_COLOR) || env.TERM === "dumb" || isSet(env.CI);
	const forced = forcedColor(env.FORCE_COLOR);
	const color = forced ?? (stdout.isTTY === true && !blocked);
	const animate = stderr.isTTY === true && !blocked && forced !== false;

	return {
		color,
		animate,
		motion: animate && !isSet(env.KHAZAD_REDUCED_MOTION),
		unicode: unicodeLocale(env),
		depth: /^(truecolor|24bit)$/i.test(env.COLORTERM ?? "") ? "truecolor" : "256",
		width: layoutWidth(stdout.columns ?? Number(env.COLUMNS ?? DEFAULT_WIDTH)),
	};
}

function present(value: string | undefined): boolean {
	return value !== undefined && value !== "";
}

function isSet(value: string | undefined): boolean {
	return value !== undefined && value !== "" && value !== "0" && value.toLowerCase() !== "false";
}

function forcedColor(value: string | undefined): boolean | undefined {
	if (value === undefined) return undefined;

	return isSet(value) || value === "";
}

function unicodeLocale(env: Environment): boolean {
	if (env.WT_SESSION !== undefined) return true;

	const locale = env.LC_ALL || env.LC_CTYPE || env.LANG || "";

	return /utf-?8/i.test(locale);
}

function layoutWidth(columns: number): number {
	if (!Number.isFinite(columns) || columns <= 0) return DEFAULT_WIDTH;

	return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.floor(columns)));
}
