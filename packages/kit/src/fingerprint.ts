import { createHash } from "node:crypto";
import { relative, resolve } from "node:path";
import { type Token, tokenize } from "./sql-text.ts";

/**
 * Version of the fingerprint recipe, the prefix digit of every fingerprint. Any change to the
 * normalization or the hashed fields bumps it: an old baseline then matches nothing instead of
 * silently matching the wrong finding.
 */
const FINGERPRINT_VERSION = 1;

const HASH_LENGTH = 16;
const NUMERIC_PIECE = /^[0-9.]$/;

/**
 * Stable id of a statement, `s1:` and 16 hex characters. The SQL is tokenized, so comments, blanks,
 * the case of keywords and unquoted names do not count; string literals and numbers become `?` (a
 * value never reaches the hash, nor the file that stores it); `$n` parameters and quoted identifiers
 * are kept as written. Contract: the same statement shape always yields the same id across runs.
 */
export function statementFingerprint(sql: string): string {
	return `s${FINGERPRINT_VERSION}:${hash(normalize(tokenize(sql)))}`;
}

/**
 * Stable id of a finding, `f1:` and 16 hex characters, from its rule id, the fingerprint of the
 * statement it was found on and its `target` (the plan node label or table name, never the plan
 * path, which shifts when the plan shape does). Time, buffers and hints are left out on purpose:
 * they vary between runs. Contract: documented in `docs/state.md`; a change bumps `FINGERPRINT_VERSION`.
 */
export function findingFingerprint(rule: string, statement: string, target: string): string {
	return `f${FINGERPRINT_VERSION}:${hash([rule, statement, target].join("\0"))}`;
}

/** What `withFingerprints` reads of a finding: its rule, the object or code it names, and its source line if any. */
export interface PlacedFinding {
	rule: string;
	node: string;
	location?: { file: string; line: number };
}

/**
 * Adds the fingerprint of findings measured on no statement: a catalog object, a line of code, a migration. Hashed
 * like `findingFingerprint`, the file in the place of the statement: its path from `root` (the git root), empty for a
 * catalog fact, so any working directory (`cwd`, what a relative file starts from) gives the same id. The line is left
 * out, it moves with every edit above; the same text a second time in a file is counted instead (`#2`), so a new copy
 * of an accepted finding is new. Contract: pass every finding of a run, those of one file in line order.
 */
export function withFingerprints<T extends PlacedFinding>(
	findings: readonly T[],
	{ root, cwd }: { root: string; cwd: string },
): (T & { fingerprint: string })[] {
	const copies = new Map<string, number>();

	return findings.map((finding) => {
		const file = finding.location ? relative(root, resolve(cwd, finding.location.file)) : "";
		const first = findingFingerprint(finding.rule, file, finding.node);
		const copy = (copies.get(first) ?? 0) + 1;

		copies.set(first, copy);

		return {
			...finding,
			fingerprint: copy === 1 ? first : findingFingerprint(finding.rule, file, `${finding.node}#${copy}`),
		};
	});
}

function normalize(tokens: Token[]): string {
	const parts: string[] = [];
	let previous: Token | undefined;

	for (const token of tokens) {
		const piece = normalizedPiece(token);
		const continuesNumber = piece === "?" && previous?.end === token.start && parts.at(-1) === "?";

		if (token.kind === "semicolon") continue;

		previous = token;

		if (!continuesNumber) parts.push(piece);
	}

	return parts.join(" ");
}

function normalizedPiece(token: Token): string {
	if (token.kind === "string") return "?";

	if (token.kind === "word") return token.text.toUpperCase();

	if (token.kind === "symbol" && NUMERIC_PIECE.test(token.text)) return "?";

	return token.text;
}

function hash(text: string): string {
	return createHash("sha256").update(text).digest("hex").slice(0, HASH_LENGTH);
}
