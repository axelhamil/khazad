import { describe, expect, test } from "bun:test";
import { CONTROL, stripAnsi } from "../ansi.ts";
import { liveProgress } from "../progress.ts";
import type { Terminal } from "../terminal.ts";

const TERMINAL: Terminal = { color: true, animate: true, unicode: true, depth: "256", width: 80 };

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

	test("a step longer than the terminal is cut to its width", () => {
		const { writes, stream } = recorder();
		const progress = liveProgress(stream, TERMINAL, () => 0);

		progress.step("x".repeat(200));
		progress.stop();

		const drawn = stripAnsi(writes[1] ?? "").replace("\r", "");

		expect(Array.from(drawn).length).toBeLessThan(TERMINAL.width);
	});
});
