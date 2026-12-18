import { describe, expect, test } from "bun:test";
import { answerJson } from "../domain/agent-request.ts";

const ANSWER = '{"decision":"no_fix","reason":"no index helps"}';
const SQL_BLOCK = "```sql\nCREATE INDEX ON orders (status);\n```";
const JSON_BLOCK = `\`\`\`json\n${ANSWER}\n\`\`\``;

describe("answerJson", () => {
	const answers: [string, string][] = [
		["the JSON block alone", JSON_BLOCK],
		["a SQL block before the JSON block", `${SQL_BLOCK}\nMeasured.\n${JSON_BLOCK}`],
		["a SQL block after the JSON block", `${JSON_BLOCK}\n${SQL_BLOCK}`],
		["the fences on the line of the JSON", `Measured.\n\`\`\`json ${ANSWER}\`\`\``],
		["a block with no language", `Measured.\n\`\`\`\n${ANSWER}\n\`\`\``],
		["a bare object after a SQL block", `${SQL_BLOCK}\n${ANSWER}`],
		["the object alone", ANSWER],
	];

	test.each(answers)("%s", (_, text) => {
		expect(answerJson(text)).toBe(ANSWER);
	});

	test("the last object wins, even a broken one: an earlier example is not the answer", () => {
		expect(answerJson(`${JSON_BLOCK}\n\`\`\`json\n{"decision":\n\`\`\``)).toBe('{"decision":');
	});
});
