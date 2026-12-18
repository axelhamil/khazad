import type { Command } from "@packages/kit/command";
import { baselineCommand } from "./commands/baseline.ts";
import { diffCommand } from "./commands/diff.ts";

/** The baseline and diff commands, in help order. The ledger is written by `apps/cli` through `recordRun`: no port. */
export function createStateCommands(): Command<unknown>[] {
	return [baselineCommand, diffCommand];
}
