import type { Command } from "@packages/kit/command";
import type { Session } from "@packages/pg/connection";
import { reportCommand } from "./commands/report.ts";

/** The report command. It reads a saved run and opens no session: no port. */
export function createReportCommands(): Command<Session>[] {
	return [reportCommand];
}
