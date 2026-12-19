import { randomUUID } from "node:crypto";
import { RULE_IDS } from "@packages/contract/rule-ids";
import { type LedgerLine, STATE_VERSION } from "@packages/contract/state";
import type { CommandFinding } from "@packages/kit/command";
import { appendLedgerLine } from "../infrastructure/state-files.ts";

/** What a run records: the command and what its output reported. */
export interface RunInput {
	command: string;
	findings: readonly Pick<CommandFinding, "rule" | "fingerprint" | "statement" | "buffers">[];
	statements: readonly string[];
	verdicts: readonly string[];
}

/** Clock and id source of a recorded run, injectable so a test fixes them. */
export interface RunIdentity {
	now: () => Date;
	id: () => string;
}

const DEFAULT_IDENTITY: RunIdentity = { now: () => new Date(), id: () => randomUUID().slice(0, 8) };

/**
 * Appends one line to `<dir>/runs.jsonl`: command, rule ids, the fingerprint of each finding, of its statement
 * when it was measured on one (a finding without a fingerprint is left out), the measured statements and the
 * verdicts; fingerprints and ids only, never a query or a value. Sorted and deduplicated, so equal runs
 * write equal lines apart from `id` and `at`.
 * Contract: one `O_APPEND` write per line, so concurrent runs never interleave; a truncated last line
 * is closed with a newline first instead of being glued to the new one.
 */
export function recordRun(dir: string, input: RunInput, identity: RunIdentity = DEFAULT_IDENTITY): LedgerLine {
	const findings = fingerprinted(input.findings);
	const line: LedgerLine = {
		schemaVersion: STATE_VERSION,
		id: identity.id(),
		at: identity.now().toISOString(),
		command: input.command,
		rules: [...new Set(findings.map((finding) => finding.rule))].sort(),
		findings,
		statements: [...new Set(input.statements)].sort(),
		verdicts: [...input.verdicts],
	};

	appendLedgerLine(dir, line);

	return line;
}

function fingerprinted(findings: RunInput["findings"]): LedgerLine["findings"] {
	const byFingerprint = new Map<string, LedgerLine["findings"][number]>();

	for (const { rule, fingerprint, statement, buffers } of findings) {
		const known = RULE_IDS.find((id) => id === rule);

		if (known && fingerprint)
			byFingerprint.set(fingerprint, {
				rule: known,
				fingerprint,
				...(statement ? { statement } : {}),
				...(buffers === undefined ? {} : { buffers }),
			});
	}

	return [...byFingerprint.values()].sort((a, b) => (a.fingerprint < b.fingerprint ? -1 : 1));
}
