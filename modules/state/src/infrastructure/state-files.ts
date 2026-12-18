import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
	BASELINE_FILE,
	type Baseline,
	LEDGER_FILE,
	type LedgerLine,
	parseBaseline,
	parseLedgerLine,
	STATE_VERSION,
} from "@packages/contract/state";
import { KhazadError } from "@packages/kit/errors";
import { writeJson } from "@packages/kit/files";

export interface Ledger {
	runs: LedgerLine[];
	warnings: string[];
}

function emptyBaseline(): Baseline {
	return { schemaVersion: STATE_VERSION, findings: [], fine: [] };
}

export function readBaseline(dir: string): Baseline {
	const path = join(dir, BASELINE_FILE);

	if (!existsSync(path)) return emptyBaseline();

	const parsed = parseBaseline(readFileSync(path, "utf8"));

	if (parsed.ok) return parsed.value;

	throw new KhazadError(
		`${path} is unreadable (${parsed.reason}): fix or delete it, khazad never rewrites it blindly.`,
	);
}

export function writeBaseline(dir: string, baseline: Baseline): void {
	writeJson(join(dir, BASELINE_FILE), baseline);
}

export function readLedger(dir: string): Ledger {
	const path = join(dir, LEDGER_FILE);

	if (!existsSync(path)) return { runs: [], warnings: [] };

	const ledger: Ledger = { runs: [], warnings: [] };

	for (const [index, line] of readFileSync(path, "utf8").split("\n").entries()) {
		if (line.trim() === "") continue;

		const parsed = parseLedgerLine(line);

		if (parsed.ok) ledger.runs.push(parsed.value);
		else ledger.warnings.push(`${LEDGER_FILE} line ${index + 1} skipped: ${parsed.reason}`);
	}

	return ledger;
}

export function appendLedgerLine(dir: string, line: LedgerLine): void {
	mkdirSync(dir, { recursive: true });

	const path = join(dir, LEDGER_FILE);
	const separator = endsMidLine(path) ? "\n" : "";

	appendFileSync(path, `${separator}${JSON.stringify(line)}\n`);
}

function endsMidLine(path: string): boolean {
	if (!existsSync(path) || statSync(path).size === 0) return false;

	return !readFileSync(path, "utf8").endsWith("\n");
}
