import { z } from "zod";

const TierSchema = z.enum(["opus", "sonnet", "haiku"]);
const EffortSchema = z.enum(["low", "medium", "high", "xhigh"]);

/**
 * Harness neutral description of one agent, read from `tools/agents/<name>/agent.json`.
 * `model.tier` names a capability level, each harness maps it to its own model; `denied` lists
 * capabilities the harnesses that can enforce them turn off, the others get them as instructions.
 * `color` is the Claude Code display color, ignored elsewhere.
 */
export const AgentSpecSchema = z
	.object({
		name: z.string().regex(/^[a-z][a-z0-9-]*$/),
		description: z.string().min(1),
		model: z.object({ tier: TierSchema, effort: EffortSchema }).strict(),
		color: z.enum(["red", "blue", "green", "yellow", "purple", "orange", "pink", "cyan"]).optional(),
		readOnlyCode: z.boolean(),
		denied: z.array(z.enum(["edit", "spawn-subagents"])),
	})
	.strict();

/** One agent spec once `AgentSpecSchema` accepted it. */
export type AgentSpec = z.infer<typeof AgentSpecSchema>;

/** Capability level of the model an agent runs on, mapped per harness. */
export type Tier = z.infer<typeof TierSchema>;
