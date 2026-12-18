import { describe, expect, test } from "bun:test";
import { detectTerminal, type Environment } from "../terminal.ts";

const TTY = { isTTY: true, columns: 120, write: () => true };
const PIPE = { isTTY: false, write: () => true };
const UTF8: Environment = { LANG: "en_US.UTF-8", TERM: "xterm-256color" };

describe("detectTerminal", () => {
	test("a TTY gets colors and animation, a pipe gets neither", () => {
		expect(detectTerminal(UTF8, TTY, TTY)).toMatchObject({ color: true, animate: true });
		expect(detectTerminal(UTF8, PIPE, PIPE)).toMatchObject({ color: false, animate: false });
	});

	test("NO_COLOR (any non-empty value), TERM=dumb and CI turn both off", () => {
		for (const env of [{ NO_COLOR: "1" }, { NO_COLOR: "0" }, { TERM: "dumb" }, { CI: "true" }])
			expect(detectTerminal({ ...UTF8, ...env }, TTY, TTY)).toMatchObject({ color: false, animate: false });

		expect(detectTerminal({ ...UTF8, NO_COLOR: "", CI: "false" }, TTY, TTY)).toMatchObject({ color: true });
	});

	test("FORCE_COLOR forces colors even piped or in CI, never the animation; FORCE_COLOR=0 turns them off", () => {
		expect(detectTerminal({ ...UTF8, FORCE_COLOR: "1", CI: "1" }, PIPE, PIPE)).toMatchObject({
			color: true,
			animate: false,
		});
		expect(detectTerminal({ ...UTF8, FORCE_COLOR: "0" }, TTY, TTY)).toMatchObject({ color: false, animate: false });
	});

	test("Unicode only on a UTF-8 locale or Windows Terminal, ASCII otherwise", () => {
		expect(detectTerminal(UTF8, TTY, TTY).unicode).toBe(true);
		expect(detectTerminal({ LANG: "C" }, TTY, TTY).unicode).toBe(false);
		expect(detectTerminal({}, TTY, TTY).unicode).toBe(false);
		expect(detectTerminal({ WT_SESSION: "x" }, TTY, TTY).unicode).toBe(true);
	});

	test("width comes from the terminal, kept between 40 and 120 columns", () => {
		expect(detectTerminal(UTF8, { ...TTY, columns: 80 }, TTY).width).toBe(80);
		expect(detectTerminal(UTF8, { ...TTY, columns: 300 }, TTY).width).toBe(120);
		expect(detectTerminal(UTF8, { ...TTY, columns: 20 }, TTY).width).toBe(40);
		expect(detectTerminal({ ...UTF8, COLUMNS: "90" }, PIPE, PIPE).width).toBe(90);
	});

	test("KHAZAD_REDUCED_MOTION keeps the progress line but stills its motion", () => {
		expect(detectTerminal(UTF8, TTY, TTY)).toMatchObject({ animate: true, motion: true });
		expect(detectTerminal({ ...UTF8, KHAZAD_REDUCED_MOTION: "1" }, TTY, TTY)).toMatchObject({
			animate: true,
			motion: false,
		});
		expect(detectTerminal({ ...UTF8, KHAZAD_REDUCED_MOTION: "0" }, TTY, TTY).motion).toBe(true);
		expect(detectTerminal(UTF8, PIPE, PIPE).motion).toBe(false);
	});

	test("24-bit colors only when COLORTERM says so", () => {
		expect(detectTerminal({ ...UTF8, COLORTERM: "truecolor" }, TTY, TTY).depth).toBe("truecolor");
		expect(detectTerminal(UTF8, TTY, TTY).depth).toBe("256");
	});
});
