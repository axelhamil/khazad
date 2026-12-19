import { KHAZAD_AGENT_ENV, KHAZAD_AGENT_URL_ENV, KHAZAD_AGENT_WRITE_ENV } from "@packages/agents/headless";
import type { OptionValues } from "@packages/kit/command";
import { UsageError } from "@packages/kit/errors";
import type { ResolvedUrl } from "@packages/pg/url";
import type { Environment } from "@packages/tui/terminal";

/** A run started by an agent `khazad autopilot` spawned: its one database, and whether its statement writes. */
export interface AgentSession {
	database: ResolvedUrl;
	writes: boolean;
}

const OUTPUT = ["json", "timeout", "lock-timeout"];
const MEASURE = [...OUTPUT, "sql", "params", "runs", "write"];
const CANDIDATE = ["after-file", "index"];

/** What the loop needs, and nothing else: a command or an option missing here is refused to the agent. */
export const AGENT_COMMANDS: ReadonlyMap<string, readonly string[]> = new Map([
	["probe", OUTPUT],
	["stats", [...OUTPUT, "columns"]],
	["rules", OUTPUT],
	["explain", [...MEASURE, "full", "generic"]],
	["investigate", [...MEASURE, "full"]],
	["advise-index", [...MEASURE, "full", "also-params", "max-columns", "top"]],
	["compare", [...MEASURE, ...CANDIDATE, "full", "generic", "check-results"]],
	["verify", [...MEASURE, ...CANDIDATE, "tenant-column"]],
]);

const READ_ONLY_HINT = "the statement you were given only reads, measure it without --write";

const HINTS = new Map([
	["url", "the database is already set, run the same command without it"],
	["config", "the project's config is already read, run the same command without it"],
	["file", 'pass the query with -e "SQL"'],
	["write", READ_ONLY_HINT],
]);

const OTHERWISE = "run the command without it and say in your answer what it left unmeasured";

/**
 * The agent session `env` describes, `undefined` outside one. Contract: a session without its database is a
 * `UsageError`, never a run on the database the project resolves to.
 */
export function agentSession(env: Environment): AgentSession | undefined {
	if (!env[KHAZAD_AGENT_ENV]) return undefined;

	const url = env[KHAZAD_AGENT_URL_ENV];

	if (!url)
		throw new UsageError(
			`${KHAZAD_AGENT_ENV} is set without ${KHAZAD_AGENT_URL_ENV}: run khazad as the autopilot gave it to you, with no variable changed.`,
		);

	return { database: { url, source: "khazad autopilot" }, writes: env[KHAZAD_AGENT_WRITE_ENV] === "1" };
}

/** Contract: throws a `UsageError` that tells the agent what to do, unless the allow list holds every option given. */
export function assertAgentMay(session: AgentSession, command: string, flags: OptionValues): void {
	const allowed = AGENT_COMMANDS.get(command);

	if (!allowed)
		throw new UsageError(
			`an agent of khazad autopilot runs only ${[...AGENT_COMMANDS.keys()].join(", ")}: answer from what they measure, or no_fix with what is missing.`,
		);

	const refused = Object.keys(flags).find(
		(option) => !allowed.includes(option) || (option === "write" && !session.writes),
	);

	if (refused)
		throw new UsageError(
			`an agent of khazad autopilot cannot pass --${refused} to ${command}: ${HINTS.get(refused) ?? OTHERWISE}.`,
		);
}
