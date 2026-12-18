import { describe, expect, test } from "bun:test";
import { CONTROL, stripAnsi } from "../ansi.ts";
import { liveProgress } from "../progress.ts";
import type { Terminal } from "../terminal.ts";

const TERMINAL: Terminal = { color: true, animate: true, motion: true, unicode: true, depth: "256", width: 80 };

function recorder() {
	const writes: string[] = [];

	return { writes, stream: { isTTY: true, write: (text: string) => writes.push(text) } };
}

describe("liveProgress", () => {
	test("writes nothing until the first step, and stop without a step writes nothing either", () => {
		const { writes, stream } = recorder();
		const progress = liveProgress(stream, TERMINAL);

		progress.stop();

		expect(writes).toEqual([]);
	});

	test("draws the scoped step path with a bar and the elapsed time, then stop clears the line", () => {
		const { writes, stream } = recorder();
		let clock = 1_000;
		const progress = liveProgress(stream, TERMINAL, () => clock);

		clock = 2_500;
		progress.within("candidate 1/3").within("baseline").step("warm run 2/4", { done: 2, total: 4 });

		const line = stripAnsi(writes.at(-1) ?? "");

		expect(writes[0]).toBe(CONTROL.hideCursor);
		expect(line).toContain("candidate 1/3 › baseline › warm run 2/4");
		expect(line).toContain("━━━━━━━───────");
		expect(line).toContain("1.5s");

		progress.stop();

		expect(writes.at(-1)).toBe(`${CONTROL.clearLine}${CONTROL.showCursor}`);
	});

	test("an amber scanner sweeps ahead of the label: its head moves as time passes", () => {
		const { writes, stream } = recorder();
		let clock = 0;
		const progress = liveProgress(stream, TERMINAL, () => clock);
		const scanner = () =>
			stripAnsi(writes.at(-1) ?? "")
				.replace("\r", "")
				.slice(0, 8);

		progress.step("cold run");
		const first = scanner();
		clock = 120;
		progress.step("cold run");
		const later = scanner();
		progress.stop();

		expect(first).toMatch(/^[▪·]{8}$/);
		expect(first).not.toBe(later);
		expect(writes.at(-2)).toContain(`${"\u001b"}[38;5;215m`);
	});

	test("reduced motion: a still marker, the same frame whatever the time, the elapsed time still counts", () => {
		const { writes, stream } = recorder();
		let clock = 0;
		const progress = liveProgress(stream, { ...TERMINAL, motion: false }, () => clock);
		const line = () => stripAnsi(writes.at(-1) ?? "").replace("\r", "");

		progress.step("cold run");
		const first = line();
		clock = 2_000;
		progress.step("cold run");
		progress.stop();

		expect(first).toBe("⋯ cold run  0.0s");
		expect(stripAnsi(writes.at(-2) ?? "")).toContain("⋯ cold run  2.0s");
	});

	test("a step longer than the terminal is cut to its width", () => {
		const { writes, stream } = recorder();
		const progress = liveProgress(stream, TERMINAL, () => 0);

		progress.step("x".repeat(200));
		progress.stop();

		const drawn = stripAnsi(writes[1] ?? "").replace("\r", "");

		expect(Array.from(drawn).length).toBeLessThan(TERMINAL.width);
	});
});
