import type { Command } from "@packages/kit/command";
import type { Session } from "@packages/pg/connection";
import type { KhazadCommands } from "./application/ports/khazad-commands.port.ts";
import type { ProjectState } from "./application/ports/project-state.port.ts";
import { type AgentHost, createAutopilotCommand } from "./commands/autopilot.ts";
import { agentFiles } from "./infrastructure/agent-files.ts";

/**
 * What the autopilot needs from the app: the khazad commands its stages run, the `.khazad/` ledger, and the
 * host an agent CLI is spawned from (the process env, and the argv that runs this khazad, put first on the
 * agent's PATH as `khazad`).
 */
export interface AutopilotDeps {
	commands: KhazadCommands;
	state: ProjectState;
	host: AgentHost;
}

/** The autopilot command; its agent hooks are the analysis and verdict files, asked to an agent CLI when missing. */
export function createAutopilotCommands(deps: AutopilotDeps): Command<Session>[] {
	return [createAutopilotCommand({ ...deps, agents: agentFiles })];
}
