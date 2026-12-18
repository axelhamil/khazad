import type { Analysis } from "@packages/contract/autopilot";
import type { VerifierVerdict } from "@packages/contract/verifier";

interface QueryRef {
	statement: string;
	dir: string;
}

export interface AgentHooks {
	analysis(query: QueryRef): Analysis | undefined;
	verdict(query: QueryRef): VerifierVerdict | undefined;
}
