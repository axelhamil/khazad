import { z } from "zod";
import { RULE_IDS } from "./rule-ids.ts";

/** Version of the `.khazad/` files (baseline and ledger lines); a renamed, retyped or removed key bumps it. */
export const STATE_VERSION = 1;

/** Default name of the state directory, at the git root. */
export const STATE_DIR = ".khazad";

/** Name of the committable baseline file inside the state directory. */
export const BASELINE_FILE = "baseline.json";

/** Name of the append-only run ledger inside the state directory; not committed. */
export const LEDGER_FILE = "runs.jsonl";

/** The `.gitignore` lines `khazad init` suggests: ignore the state, keep the baseline. */
export const GITIGNORE_LINES = [`${STATE_DIR}/*`, `!${STATE_DIR}/${BASELINE_FILE}`] as const;

const FingerprintSchema = z.string().regex(/^[fs][0-9]+:[0-9a-f]{16}$/);

const AcceptedFindingSchema = z.strictObject({
	fingerprint: FingerprintSchema,
	rule: z.enum(RULE_IDS),
	acceptedAt: z.iso.datetime(),
	buffers: z
		.number()
		.optional()
		.describe("shared hit + read of the finding when accepted, what `--fail-on new` compares"),
});

const CheckedFineSchema = z.strictObject({
	fingerprint: FingerprintSchema.describe("statement fingerprint"),
	checkedAt: z.iso.datetime(),
});

/**
 * `.khazad/baseline.json`: the findings a team accepted (by fingerprint) and the statements checked
 * fine (measured with no finding). Only fingerprints and rule ids: no query text, no value.
 */
export const BaselineSchema = z.strictObject({
	schemaVersion: z.literal(STATE_VERSION),
	findings: z.array(AcceptedFindingSchema),
	fine: z.array(CheckedFineSchema),
});

/** A validated baseline file. */
export type Baseline = z.infer<typeof BaselineSchema>;

/** One accepted finding of the baseline. */
export type AcceptedFinding = z.infer<typeof AcceptedFindingSchema>;

/** One statement checked fine in the baseline. */
export type CheckedFine = z.infer<typeof CheckedFineSchema>;

/**
 * One line of `.khazad/runs.jsonl`, written by `--record`. `findings` carry the finding fingerprint
 * and the fingerprint of its statement; `statements` every statement the run measured; `verdicts`
 * the keep or reject decisions. Fingerprints and ids only: never a query, a parameter or a result.
 */
export const LedgerLineSchema = z.strictObject({
	schemaVersion: z.literal(STATE_VERSION),
	id: z.string().min(1),
	at: z.iso.datetime(),
	command: z.string().min(1),
	rules: z.array(z.enum(RULE_IDS)),
	findings: z.array(
		z.strictObject({
			rule: z.enum(RULE_IDS),
			fingerprint: FingerprintSchema,
			statement: FingerprintSchema,
			buffers: z.number().optional(),
		}),
	),
	statements: z.array(FingerprintSchema),
	verdicts: z.array(z.string()),
});

/** A validated ledger line. */
export type LedgerLine = z.infer<typeof LedgerLineSchema>;

/** Outcome of reading a stored text: the value, or the one-line reason it is unusable. */
export type StateParse<T> = { ok: true; value: T } | { ok: false; reason: string };

/** Parses the text of `baseline.json`. Contract: never throws; a bad text is `{ ok: false, reason }`. */
export function parseBaseline(text: string): StateParse<Baseline> {
	return parseStored(text, BaselineSchema);
}

/** Parses one line of `runs.jsonl`. Contract: never throws; a truncated or unknown line is `{ ok: false, reason }`. */
export function parseLedgerLine(line: string): StateParse<LedgerLine> {
	return parseStored(line, LedgerLineSchema);
}

/**
 * Parses a stored JSON text against `schema`: the `.khazad/` files and the autopilot run files.
 * Contract: never throws; bad JSON or a document off the schema is `{ ok: false, reason }`, the reason
 * naming the first failing path.
 */
export function parseStored<T>(text: string, schema: z.ZodType<T>): StateParse<T> {
	let raw: unknown;

	try {
		raw = JSON.parse(text);
	} catch {
		return { ok: false, reason: "not valid JSON" };
	}

	const parsed = schema.safeParse(raw);

	if (parsed.success) return { ok: true, value: parsed.data };

	const issue = parsed.error.issues[0];

	return { ok: false, reason: `${issue?.path.join(".") || "(root)"}: ${issue?.message ?? "invalid"}` };
}
