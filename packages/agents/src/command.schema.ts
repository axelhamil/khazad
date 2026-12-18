import { z } from "zod";

/**
 * Harness neutral description of one slash command, read from `tools/agents/commands/<name>/command.json`.
 * `argumentHint` is the autocomplete hint of the harnesses that show one; `readOnlyCode` makes the
 * Codex adapter state in text that the command never edits a file, since Codex cannot enforce it.
 */
export const CommandSpecSchema = z
	.object({
		name: z.string().regex(/^[a-z][a-z0-9-]*$/),
		description: z.string().min(1),
		argumentHint: z.string().min(1).optional(),
		readOnlyCode: z.boolean(),
	})
	.strict();

/** One command spec once `CommandSpecSchema` accepted it. */
export type CommandSpec = z.infer<typeof CommandSpecSchema>;
