import { blend, CONTROL, type Hex, type Paint, paint, visibleWidth } from "./ansi.ts";
import type { OutputStream, Terminal } from "./terminal.ts";
import { type Glyphs, glyphsFor, PALETTE } from "./theme.ts";

/** Where a counted step stands: `done` of `total` units finished. */
export interface StepCount {
	done: number;
	total: number;
}

/**
 * What a long command reports while it works: the current step, counted when it has a total. `within`
 * scopes the steps of a phase ("baseline", "candidate 2/3") so nested work reads as one path.
 * Contract: reporting never writes on stdout and never fails the command.
 */
export interface Progress {
	step(label: string, count?: StepCount): void;
	within(label: string): Progress;
}

/** A `Progress` that draws until `stop`, which erases its line and shows the cursor again. */
export interface LiveProgress extends Progress {
	stop(): void;
}

/** Reports nothing: pipes, files, CI, `--json` and the tests. */
export const silentProgress: LiveProgress = {
	step: () => undefined,
	within: () => silentProgress,
	stop: () => undefined,
};

const FRAME_MS = 40;
const STILL_FRAME_MS = 1_000;
const BAR_WIDTH = 14;

interface State {
	path: string[];
	count: StepCount | undefined;
	startedAt: number;
	timer: ReturnType<typeof setInterval> | undefined;
}

/**
 * Live progress on `stream` (stderr), one calm line cut to the terminal width: an amber scanner sweeping
 * eight cells with a fading trail, the step path with a soft highlight passing over it, a bar for counted
 * steps and the dimmed elapsed time, redrawn every 40 ms. Under reduced motion (`terminal.motion` false)
 * a still `⋯` replaces the scanner, the highlight is gone and the line is redrawn once a second. The
 * animation phase comes from `now` (injectable for the tests), never from a frame counter. Nothing is
 * written before the first step; `stop` (call it in a `finally`) clears the line, so a failure leaves no
 * residue.
 */
export function liveProgress(stream: OutputStream, terminal: Terminal, now: () => number = Date.now): LiveProgress {
	const state: State = { path: [], count: undefined, startedAt: now(), timer: undefined };
	const draw = () => stream.write(`${CONTROL.clearLine}${progressLine(state, terminal, now())}`);
	const report = (path: string[], count?: StepCount) => {
		state.path = path;
		state.count = count;

		if (!state.timer) start(stream, state, terminal, draw);

		draw();
	};
	const scoped = (prefix: string[]): Progress => ({
		step: (label, count) => report([...prefix, label], count),
		within: (label) => scoped([...prefix, label]),
	});

	return {
		...scoped([]),
		stop: () => {
			if (!state.timer) return;

			clearInterval(state.timer);
			state.timer = undefined;
			stream.write(`${CONTROL.clearLine}${CONTROL.showCursor}`);
		},
	};
}

function start(stream: OutputStream, state: State, terminal: Terminal, draw: () => void): void {
	stream.write(CONTROL.hideCursor);
	state.timer = setInterval(draw, terminal.motion ? FRAME_MS : STILL_FRAME_MS);
	state.timer.unref?.();
}

type Ink = (text: string, style: Paint) => string;

function progressLine(state: State, terminal: Terminal, now: number): string {
	const glyphs = glyphsFor(terminal.unicode);
	const ink: Ink = (text, style) => (terminal.color ? paint(text, style, terminal.depth) : text);
	const elapsedMs = now - state.startedAt;
	const marker = terminal.motion ? scanner(elapsedMs, glyphs, ink) : ink(glyphs.still, { fg: PALETTE.amber });
	const bar = state.count ? `  ${stepBar(state.count, terminal.unicode, ink)}` : "";
	const elapsed = `  ${(elapsedMs / 1000).toFixed(1)}s`;
	const room = terminal.width - 1 - visibleWidth(marker) - 1 - visibleWidth(bar) - elapsed.length;
	const label = fitLabel(state.path.join(` ${glyphs.separator} `), room, glyphs.ellipsis);
	const shown = terminal.motion ? shimmer(label, elapsedMs, ink) : ink(label, { fg: PALETTE.frost });

	return `${marker} ${shown}${bar}${ink(elapsed, { fg: PALETTE.slate })}`;
}

function fitLabel(label: string, room: number, ellipsis: string): string {
	const chars = Array.from(label);

	return chars.length > room ? `${chars.slice(0, Math.max(0, room - 1)).join("")}${ellipsis}` : label;
}

const SCANNER_CELLS = 8;
const HOLD_END = 4;
const HOLD_START = 10;
const TRAIL = [1, 0.8, 0.5, 0.3, 0.16];
const SCANNER_CYCLE = SCANNER_CELLS + HOLD_END + (SCANNER_CELLS - 1) + HOLD_START;

interface Sweep {
	head: number;
	forward: boolean;
	resting: number;
}

function sweepAt(frame: number): Sweep {
	const step = frame % SCANNER_CYCLE;
	const last = SCANNER_CELLS - 1;

	if (step < SCANNER_CELLS) return { head: step, forward: true, resting: 0 };

	if (step < SCANNER_CELLS + HOLD_END) return { head: last, forward: true, resting: step - last };

	const back = step - SCANNER_CELLS - HOLD_END;

	if (back < last) return { head: last - 1 - back, forward: false, resting: 0 };

	return { head: 0, forward: false, resting: back - last + 1 };
}

function scanner(elapsedMs: number, glyphs: Glyphs, ink: Ink): string {
	const sweep = sweepAt(Math.floor(elapsedMs / FRAME_MS));

	return Array.from({ length: SCANNER_CELLS }, (_, cell) => {
		const behind = (sweep.forward ? sweep.head - cell : cell - sweep.head) + sweep.resting;
		const glow = behind >= 0 ? (TRAIL[behind] ?? 0) : 0;

		if (glow === 0) return ink(glyphs.scanOff, { fg: PALETTE.deep });

		return ink(glyphs.scanOn, { fg: blend(PALETTE.ink, PALETTE.amber, glow) });
	}).join("");
}

const SHIMMER_MS = 1_800;
const SHIMMER_BAND = 6;

function shimmer(label: string, elapsedMs: number, ink: Ink): string {
	const chars = Array.from(label);
	const progress = (elapsedMs % SHIMMER_MS) / SHIMMER_MS;
	const front = -SHIMMER_BAND + easeInOut(progress) * (chars.length + SHIMMER_BAND * 3);
	const colorAt = (column: number) =>
		blend(PALETTE.slate, PALETTE.frost, Math.max(0, 1 - Math.abs(column - front) / SHIMMER_BAND));

	return runs(chars, colorAt)
		.map((run) => ink(run.text, { fg: run.color }))
		.join("");
}

function runs(chars: string[], colorAt: (column: number) => Hex): { text: string; color: Hex }[] {
	return chars.reduce<{ text: string; color: Hex }[]>((merged, char, column) => {
		const color = colorAt(column);
		const last = merged.at(-1);

		if (last?.color === color) last.text += char;
		else merged.push({ text: char, color });

		return merged;
	}, []);
}

function easeInOut(progress: number): number {
	return progress < 0.5 ? 2 * progress * progress : 1 - (-2 * progress + 2) ** 2 / 2;
}

function stepBar(count: StepCount, unicode: boolean, ink: Ink): string {
	const ratio = count.total > 0 ? Math.min(1, count.done / count.total) : 0;
	const filled = Math.round(ratio * BAR_WIDTH);
	const [on, off] = unicode ? ["━", "─"] : ["=", "-"];

	return `${ink(on.repeat(filled), { fg: PALETTE.amber })}${ink(off.repeat(BAR_WIDTH - filled), { fg: PALETTE.deep })}`;
}
