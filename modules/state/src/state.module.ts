import type { Command } from "@packages/kit/command";
import { baselineCommand } from "./commands/baseline.ts";

/** The baseline command, in help order. The ledger is written by `apps/cli` through `recordRun`: no port. */
export function createStateCommands(): Command<unknown>[] {
	return [baselineCommand];
}
