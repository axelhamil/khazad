import { estimateTokens } from "@packages/agents/token-budget";
import { type Envelope, EnvelopeSchema, failureEnvelope } from "@packages/contract/envelope";
import { type KhazadRun, RUN_TIMEOUT_MINUTES } from "./khazad-process.ts";

/** Ceiling of one result, in estimated tokens: under the 25,000 tokens and 50,000 characters of Claude Code. */
const RESULT_TOKEN_BUDGET = 10_000;

/** How much of a result is kept, tried from the largest until it fits. */
const CUTS = [
	{ items: 50, characters: 4000 },
	{ items: 20, characters: 1500 },
	{ items: 10, characters: 600 },
	{ items: 5, characters: 200 },
];

/** A tool result: the khazad envelope as text, then, when needed, what to do about it. */
export interface ToolResult {
	[key: string]: unknown;
	content: { type: "text"; text: string }[];
	isError: boolean;
}

type ErrorCode = NonNullable<Envelope["error"]>["code"];

const ADVICE: Record<ErrorCode, string> = {
	unsafe_target:
		"khazad runs on a local database only and nothing overrides that: do not retry and do not look for another address. Ask the user for a local or disposable PostgreSQL, to set as DATABASE_URL where the khazad MCP server is declared, then to restart the server.",
	usage:
		"Fix the input the message names and call again. Command line options and the database URL are not tool inputs: the user sets them where the khazad MCP server is declared.",
	database:
		"If the server is unreachable, ask the user to start the local database. Otherwise the statement failed: fix the SQL or its params with the message above and call again.",
	runtime: "This is a failure of khazad itself: report the message to the user instead of retrying.",
};

const STILL_RUNNING =
	"Nothing is committed, but the statement it was running goes on in the database, its locks held, until its statement timeout (30s unless --timeout says otherwise).";

const STOPPED: Record<NonNullable<KhazadRun["stopped"]>, string> = {
	timeout: `khazad was stopped after ${RUN_TIMEOUT_MINUTES} minutes. ${STILL_RUNNING} Then call again with fewer runs (runs: 1) or a narrower query.`,
	cancelled: `The call was cancelled before khazad finished. ${STILL_RUNNING}`,
};

/**
 * The tool result of a run. Contract: `isError` follows the envelope, not the exit code (1 only means a finding
 * matched the `--fail-on` of the project config); a success too large for a client is cut, stays valid JSON and
 * names what is missing, or is a failure that says so when no cut makes it fit.
 */
export function toToolResult(command: string, { stdout, stderr, stopped }: KhazadRun): ToolResult {
	if (stopped) return failure(command, "runtime", STOPPED[stopped], undefined);

	const envelope = parse(stdout);

	if (!envelope) return failure(command, "runtime", stderr.trim() || "khazad printed no result.");

	if (envelope.error) return failure(command, envelope.error.code, envelope.error.message);

	const fitting = fitted(envelope);
	const advice = `Ask for less, or have the user run the khazad ${command} command in a terminal for all of it.`;

	if (!fitting) return failure(command, "runtime", "khazad ran, but its result is too large for a tool.", advice);

	const { text, missing } = fitting;
	const note = `Cut to fit: ${missing.join("; ")}. ${advice}`;

	return { content: texts(missing.length > 0 ? [text, note] : [text]), isError: false };
}

/** A failed call: the same failure envelope the CLI prints, and what the agent should do next. */
export function failure(
	command: string,
	code: ErrorCode,
	message: string,
	advice: string | undefined = ADVICE[code],
): ToolResult {
	const envelope = JSON.stringify(failureEnvelope(command, { code, message }));

	return { content: texts(advice ? [envelope, advice] : [envelope]), isError: true };
}

function texts(values: string[]): ToolResult["content"] {
	return values.map((text) => ({ type: "text", text }));
}

function parse(stdout: string): Envelope | undefined {
	try {
		return EnvelopeSchema.parse(JSON.parse(stdout));
	} catch {
		return undefined;
	}
}

interface Fitted {
	text: string;
	missing: string[];
}

function fitted(envelope: Envelope): Fitted | undefined {
	const whole = JSON.stringify(envelope);

	if (fits(whole)) return { text: whole, missing: [] };

	for (const cut of CUTS) {
		const attempt = cutTo(envelope, cut);

		if (fits(attempt.text)) return attempt;
	}

	return undefined;
}

function fits(text: string): boolean {
	return estimateTokens(text) <= RESULT_TOKEN_BUDGET;
}

function cutTo(envelope: Envelope, { items, characters }: (typeof CUTS)[number]): Fitted {
	const lists: string[] = [];
	let textsCut = false;

	const shrink = (value: unknown, path: string): unknown => {
		if (typeof value === "string") {
			if (value.length <= characters) return value;

			textsCut = true;

			return `${value.slice(0, characters)}...`;
		}

		if (Array.isArray(value)) {
			if (value.length > items) lists.push(`${path} holds ${items} of ${value.length} items`);

			return value.slice(0, items).map((item, index) => shrink(item, `${path}[${index}]`));
		}

		if (typeof value !== "object" || value === null) return value;

		return Object.fromEntries(
			Object.entries(value).map(([key, item]) => [key, shrink(item, path ? `${path}.${key}` : key)]),
		);
	};

	const text = JSON.stringify(shrink(envelope, ""));

	return { text, missing: [...lists.slice(0, 5), ...(textsCut ? [`texts over ${characters} characters`] : [])] };
}
