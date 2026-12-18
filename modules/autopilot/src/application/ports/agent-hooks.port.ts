import type { Analysis } from "@packages/contract/autopilot";
import type { VerifierVerdict } from "@packages/contract/verifier";

/** One query of a run, as an agent hook sees it: its statement fingerprint and its stage directory. */
interface QueryRef {
	statement: string;
	dir: string;
}

/** What the agents answered for a query; `undefined` while the agent has not written it yet. */
export interface AgentHooks {
	analysis(query: QueryRef): Analysis | undefined;
	verdict(query: QueryRef): VerifierVerdict | undefined;
}
