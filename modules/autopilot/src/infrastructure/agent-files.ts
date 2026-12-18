import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AUTOPILOT_FILES, parseAnalysis, parseVerdict } from "@packages/contract/autopilot";
import type { StateParse } from "@packages/contract/state";
import { UsageError } from "@packages/kit/errors";
import type { AgentHooks } from "../application/ports/agent-hooks.port.ts";

export const agentFiles: AgentHooks = {
	analysis: ({ dir }) => readAgentFile(join(dir, AUTOPILOT_FILES.analysis), parseAnalysis),
	verdict: ({ dir }) => readAgentFile(join(dir, AUTOPILOT_FILES.verdict), parseVerdict),
};

function readAgentFile<T>(path: string, parse: (text: string) => StateParse<T>): T | undefined {
	if (!existsSync(path)) return undefined;

	const parsed = parse(readFileSync(path, "utf8"));

	if (parsed.ok) return parsed.value;

	throw new UsageError(`${path} is off the contract (${parsed.reason}): rewrite it, then khazad autopilot --resume.`);
}
