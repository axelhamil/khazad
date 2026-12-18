import {
	HEADLESS_CLIS,
	type HeadlessAgent,
	type HeadlessCli,
	harnessSession,
	installedAgentFile,
} from "@packages/agents/headless";
import { UsageError } from "@packages/kit/errors";
import { type Environment, onPath } from "../infrastructure/agent-process.ts";

export const AGENT_OPTIONS = ["auto", "claude", "codex", "opencode", "none"] as const;

export type AgentChoice =
	| { cli: HeadlessCli; agentFiles: Record<HeadlessAgent, string> }
	| { cli: null; reason: string };

export interface AgentLookup {
	env: Environment;
	home: string;
	cwd: string;
}

const AGENTS: HeadlessAgent[] = ["sql-optimizer", "sql-verifier"];

const CODEX_REFUSED =
	"--agent codex: codex exec cannot select an installed agent and its sandbox refuses the database socket, so khazad does not drive it; inside Codex run $khazad-autopilot, else pass --agent claude or opencode.";

export function chooseAgent(wanted: string | undefined, host: AgentLookup): AgentChoice {
	const option = AGENT_OPTIONS.find((candidate) => candidate === (wanted ?? "auto"));

	if (!option) throw new UsageError(`--agent expects one of ${AGENT_OPTIONS.join(", ")}.`);

	if (option === "none") return { cli: null, reason: "--agent none" };

	if (option === "codex") throw new UsageError(CODEX_REFUSED);

	if (option === "auto") return autoChoice(host);

	if (!onPath(option, host.env)) throw new UsageError(`${option} is not on PATH: install it, or pass --agent none.`);

	return installed(option, host);
}

function autoChoice(host: AgentLookup): AgentChoice {
	const session = harnessSession(host.env);

	if (session)
		return {
			cli: null,
			reason: `inside a ${session} session: the harness drives the agents (/khazad-autopilot), khazad starts no nested one`,
		};

	const cli = HEADLESS_CLIS.find((candidate) => onPath(candidate, host.env));

	if (!cli) return { cli: null, reason: `no agent CLI on PATH (${HEADLESS_CLIS.join(", ")})` };

	return installed(cli, host);
}

function installed(cli: HeadlessCli, host: AgentLookup): AgentChoice {
	const [optimizer, verifier] = AGENTS.map((agent) => installedAgentFile(cli, agent, host));

	if (!optimizer || !verifier)
		throw new UsageError(
			`sql-optimizer and sql-verifier are not installed for ${cli}: run khazad install --harness ${cli}, or pass --agent none.`,
		);

	return { cli, agentFiles: { "sql-optimizer": optimizer, "sql-verifier": verifier } };
}
