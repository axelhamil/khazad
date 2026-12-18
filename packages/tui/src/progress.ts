import { CONTROL, type Paint, paint, visibleWidth } from "./ansi.ts";
import type { OutputStream, Terminal } from "./terminal.ts";
import { glyphsFor, PALETTE } from "./theme.ts";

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

const FRAME_MS = 80;
const BAR_WIDTH = 14;

interface State {
	path: string[];
	count: StepCount | undefined;
	frame: number;
	startedAt: number;
	timer: ReturnType<typeof setInterval> | undefined;
}

/**
 * Live progress on `stream` (stderr): an amber braille spinner, the step path, a bar for counted steps and
 * the elapsed time, redrawn every 80 ms on one line cut to the terminal width. Nothing is written before
 * the first step; `stop` (call it in a `finally`) clears the line, so a failure leaves no residue.
 * `now` is injectable for the tests.
 */
export function liveProgress(stream: OutputStream, terminal: Terminal, now: () => number = Date.now): LiveProgress {
	const state: State = { path: [], count: undefined, frame: 0, startedAt: now(), timer: undefined };
	const draw = () => stream.write(`${CONTROL.clearLine}${progressLine(state, terminal, now())}`);
	const report = (path: string[], count?: StepCount) => {
		state.path = path;
		state.count = count;

		if (!state.timer) start(stream, state, draw);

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

function start(stream: OutputStream, state: State, draw: () => void): void {
	stream.write(CONTROL.hideCursor);
	state.timer = setInterval(() => {
		state.frame += 1;
		draw();
	}, FRAME_MS);
	state.timer.unref?.();
}

function progressLine(state: State, terminal: Terminal, now: number): string {
	const glyphs = glyphsFor(terminal.unicode);
	const ink = (text: string, style: Paint) => (terminal.color ? paint(text, style, terminal.depth) : text);
	const spinner = glyphs.spinner[state.frame % glyphs.spinner.length] ?? "";
	const label = state.path.join(` ${glyphs.separator} `);
	const bar = state.count ? `  ${stepBar(state.count, terminal.unicode, ink)}` : "";
	const elapsed = `  ${((now - state.startedAt) / 1000).toFixed(1)}s`;
	const room = terminal.width - 1 - 2 - visibleWidth(bar) - elapsed.length;
	const shown = label.length > room ? `${label.slice(0, Math.max(0, room - 1))}${glyphs.ellipsis}` : label;

	return `${ink(spinner, { fg: PALETTE.amber })} ${ink(shown, { fg: PALETTE.frost })}${bar}${ink(elapsed, { fg: PALETTE.slate })}`;
}

function stepBar(count: StepCount, unicode: boolean, ink: (text: string, style: Paint) => string): string {
	const ratio = count.total > 0 ? Math.min(1, count.done / count.total) : 0;
	const filled = Math.round(ratio * BAR_WIDTH);
	const [on, off] = unicode ? ["━", "─"] : ["=", "-"];

	return `${ink(on.repeat(filled), { fg: PALETTE.amber })}${ink(off.repeat(BAR_WIDTH - filled), { fg: PALETTE.deep })}`;
}
