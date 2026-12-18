import { describe, expect, test } from "bun:test";
import { actionPinProblems } from "./action-pins.ts";

const VERSION = "0.1.1";
const BUMPED = ["README.md"];

function example(ref: string): string {
	return `\`\`\`yaml\n- uses: axelhamil/khazad@${ref}\n\`\`\`\n`;
}

function marked(markdown: string): string {
	return `<!-- x-release-please-start-version -->\n\n${markdown}\n<!-- x-release-please-end -->\n`;
}

describe("actionPinProblems", () => {
	test("passes an example on the released tag that release-please bumps", () => {
		const doc = { path: "README.md", text: marked(example("v0.1.1")) };

		expect(actionPinProblems([doc], VERSION, BUMPED)).toEqual([]);
	});

	test.each(["v1", "v0.1.0", "v0.1.10", "main"])("refuses an example on %s", (ref) => {
		const doc = { path: "README.md", text: marked(example(ref)) };

		expect(actionPinProblems([doc], VERSION, BUMPED)).toEqual([
			`README.md:4 pins axelhamil/khazad@${ref}, the released tag is v0.1.1`,
		]);
	});

	test("refuses an example the next release would leave behind", () => {
		const unmarked = { path: "README.md", text: `${marked(example("v0.1.1"))}\n${example("v0.1.1")}` };
		const unlisted = { path: "docs/github-action.md", text: marked(example("v0.1.1")) };

		expect(actionPinProblems([unmarked, unlisted], VERSION, BUMPED)).toEqual([
			"README.md quotes axelhamil/khazad@ outside an x-release-please version block",
			"docs/github-action.md quotes axelhamil/khazad@ but is not in extra-files of release-please-config.json",
		]);
	});

	test("ignores a doc without an example", () => {
		const doc = { path: "docs/demos.md", text: "`claude plugin install khazad@khazad`" };

		expect(actionPinProblems([doc], VERSION, BUMPED)).toEqual([]);
	});
});
