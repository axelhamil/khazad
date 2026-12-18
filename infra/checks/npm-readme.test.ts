import { describe, expect, test } from "bun:test";
import { npmReadme } from "./npm-readme.ts";

const RAW = "https://raw.githubusercontent.com/axelhamil/khazad/v1.2.3";
const BLOB = "https://github.com/axelhamil/khazad/blob/v1.2.3";
const VIDEO = "https://github.com/user-attachments/assets/0000-aaaa";

describe("npmReadme", () => {
	test("pins relative images to the raw tag URL", () => {
		const readme = '<source srcset="docs/a.svg">\n<img src="docs/b.svg" alt="b">\n![c](./docs/c.png)';

		expect(npmReadme(readme, "1.2.3")).toBe(
			`<source srcset="${RAW}/docs/a.svg">\n<img src="${RAW}/docs/b.svg" alt="b">\n![c](${RAW}/docs/c.png)`,
		);
	});

	test("pins relative links, anchors kept, to the blob tag URL", () => {
		const readme = '[s](SECURITY.md#rules) <a href="bench/AGENTS.md">b</a> [![i](docs/i.png)](docs/i.md)';

		expect(npmReadme(readme, "1.2.3")).toBe(
			`[s](${BLOB}/SECURITY.md#rules) <a href="${BLOB}/bench/AGENTS.md">b</a> [![i](${RAW}/docs/i.png)](${BLOB}/docs/i.md)`,
		);
	});

	test("leaves absolute URLs, page anchors and fenced code alone", () => {
		const readme = "[a](https://bun.sh) [b](#quick-start)\n```ts\nx[0](y)\n```\n";

		expect(npmReadme(readme, "1.2.3")).toBe(readme);
	});

	test("shows a bare video URL as its poster linked to the video", () => {
		const readme = `${VIDEO}\n\n<sub>See the <a href="docs/assets/demo.png">final frame</a>.</sub>`;

		expect(npmReadme(readme, "1.2.3")).toStartWith(
			`[![Watch the demo video](${RAW}/docs/assets/demo.png)](${VIDEO})\n`,
		);
	});

	test("refuses a video with no poster to show", () => {
		expect(() => npmReadme(`${VIDEO}\n`, "1.2.3")).toThrow("poster");
	});
});
