import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { HARNESSES } from "@packages/agents/generate";
import { RULE_IDS } from "@packages/contract/rule-ids";
import { COMMANDS } from "../../apps/cli/src/cli.container.ts";
import { trackedFiles } from "./tracked-files.ts";

/** The nouns a doc may quote a count of, each with the number the code holds. */
export interface DocCounts {
	harnesses: number;
	agents: number;
	"rule ids": number;
	"CLI commands": number;
	tickets: number;
}

/** A count a doc quotes that differs from the code: where, which noun, the quoted and the real number. */
export interface WrongCount {
	file: string;
	line: number;
	noun: keyof DocCounts;
	quoted: number;
	actual: number;
}

const NUMBER_WORDS: readonly string[] = [
	"zero",
	"one",
	"two",
	"three",
	"four",
	"five",
	"six",
	"seven",
	"eight",
	"nine",
	"ten",
	"eleven",
	"twelve",
	"thirteen",
	"fourteen",
	"fifteen",
	"sixteen",
	"seventeen",
	"eighteen",
	"nineteen",
	"twenty",
];

const NOUNS: readonly (keyof DocCounts)[] = ["harnesses", "agents", "rule ids", "CLI commands", "tickets"];

const QUOTED_COUNT = new RegExp(
	`(?<![\\w-])(\\d+|${NUMBER_WORDS.join("|")})\\s+(${NOUNS.map((noun) => noun.replace(" ", "\\s+")).join("|")})\\b`,
	"gi",
);

/** Docs that quote another time or source: research notes, historical plans, future tickets, the generated changelog. */
export const UNCHECKED_DOCS = /^(?:docs\/research\/|docs\/plans\/|docs\/roadmap\/tickets\/|CHANGELOG\.md$)/;

const AGENT_SOURCES_DIR = join("tools", "agents");
const TICKETS_DIR = join("docs", "roadmap", "tickets");

function toNumber(quoted: string): number {
	const word = NUMBER_WORDS.indexOf(quoted.toLowerCase());

	return word === -1 ? Number(quoted) : word;
}

function toNoun(quoted: string): keyof DocCounts | undefined {
	const normalized = quoted.replace(/\s+/g, " ").toLowerCase();

	return NOUNS.find((noun) => noun.toLowerCase() === normalized);
}

function wrongCountsInLine(file: string, line: number, text: string, truth: DocCounts): WrongCount[] {
	return [...text.matchAll(QUOTED_COUNT)].flatMap(([, quotedNumber = "", quotedNoun = ""]) => {
		const noun = toNoun(quotedNoun);

		if (!noun) return [];

		const quoted = toNumber(quotedNumber);
		const actual = truth[noun];

		return quoted === actual ? [] : [{ file, line, noun, quoted, actual }];
	});
}

/**
 * Counts quoted in the given markdown files of `root` ("three harnesses", "20 rule ids",
 * "12 CLI commands") that differ from `truth`. Numbers in digits or words up to twenty; plain
 * "commands" or "rules" are not read (SQL commands, lint rules). Research notes, historical plans,
 * roadmap tickets and the generated changelog are skipped. In file order, then line.
 */
export function findWrongCounts(root: string, files: readonly string[], truth: DocCounts): WrongCount[] {
	return files
		.filter((file) => file.endsWith(".md") && !UNCHECKED_DOCS.test(file))
		.sort()
		.flatMap((file) =>
			readFileSync(join(root, file), "utf8")
				.split("\n")
				.flatMap((text, index) => wrongCountsInLine(file, index + 1, text, truth)),
		);
}

function countEntries(dir: string, keep: (name: string, isDirectory: boolean) => boolean): number {
	return readdirSync(dir, { withFileTypes: true }).filter((entry) => keep(entry.name, entry.isDirectory())).length;
}

/**
 * The counts the code holds: harnesses (`HARNESSES`), agent sources (`tools/agents/*`, generated
 * adapters and `commands/` aside), rule ids (`RULE_IDS`), CLI commands (`COMMANDS` of `apps/cli`) and roadmap tickets.
 */
export function codeCounts(root: string): DocCounts {
	return {
		harnesses: HARNESSES.length,
		agents: countEntries(
			join(root, AGENT_SOURCES_DIR),
			(name, isDirectory) => isDirectory && name !== "generated" && name !== "commands",
		),
		"rule ids": RULE_IDS.length,
		"CLI commands": COMMANDS.length,
		tickets: countEntries(join(root, TICKETS_DIR), (name, isDirectory) => !isDirectory && name.endsWith(".md")),
	};
}

if (import.meta.main) {
	const root = join(import.meta.dir, "..", "..");
	const wrong = findWrongCounts(root, trackedFiles(root, ["*.md"]), codeCounts(root));

	for (const { file, line, noun, quoted, actual } of wrong) {
		process.stderr.write(`${file}:${line} quotes ${quoted} ${noun}, the code has ${actual}\n`);
	}

	if (wrong.length > 0) {
		process.stderr.write(`check:docs-count: ${wrong.length} counts in docs differ from the code\n`);
		process.exit(1);
	}

	process.stdout.write("check:docs-count: every count quoted in docs matches the code\n");
}
