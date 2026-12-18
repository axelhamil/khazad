import type { Command } from "@packages/kit/command";
import type { Session } from "@packages/pg/connection";
import type { KhazadCommands } from "./application/ports/khazad-commands.port.ts";
import type { ProjectState } from "./application/ports/project-state.port.ts";
import { createAutopilotCommand } from "./commands/autopilot.ts";
import { agentFiles } from "./infrastructure/agent-files.ts";

/** Ports the autopilot needs from the app: the khazad commands its stages run and the `.khazad/` ledger. */
export interface AutopilotDeps {
	commands: KhazadCommands;
	state: ProjectState;
}

/** The autopilot command; its agent hooks are the analysis and verdict files the agents write. */
export function createAutopilotCommands(deps: AutopilotDeps): Command<Session>[] {
	return [createAutopilotCommand({ ...deps, agents: agentFiles })];
}
