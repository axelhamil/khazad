import { z } from "zod";

const CounterexampleSchema = z
	.strictObject({
		scenario: z
			.string()
			.describe("a verify scenario (`given`, `hot`, `cold`, `rare`, `largest_tenant`) or the value the verifier tried"),
		params: z.array(z.unknown()).describe("the parameters the counterexample ran with"),
		check: z
			.string()
			.describe("the failed verify check, or the attack that broke the proposal (`null_param`, `write_rate`)"),
		evidence: z.string().describe("the measured fact: the khazad command line to replay and the numbers it printed"),
	})
	.meta({ id: "Counterexample" });

/**
 * The verdict of the read-only `sql-verifier` agent on a proposal `khazad verify` measured: `confirmed`
 * when every attack held, `downgraded` when the fix holds only within a measured limit, `rejected`
 * when a measured counterexample breaks it. Contract: anything but `confirmed` carries its counterexample.
 */
export const VerifierVerdictSchema = z
	.discriminatedUnion("decision", [
		z.strictObject({ decision: z.literal("confirmed"), reason: z.string() }),
		z.strictObject({
			decision: z.enum(["downgraded", "rejected"]),
			reason: z.string(),
			counterexample: CounterexampleSchema,
		}),
	])
	.meta({ id: "VerifierVerdict" });

/** A validated `sql-verifier` verdict. */
export type VerifierVerdict = z.infer<typeof VerifierVerdictSchema>;

/** What a proposal that no verifier checked is marked, in the report and in the ledger. */
export const UNVERIFIED = "unverified";

/**
 * The verdict stored for a proposal (ledger line, report), from the `verified` field of its verify run:
 * the verifier's decision, never the proposer's `keep`, or `UNVERIFIED` when no verifier verdict is attached.
 */
export function storedVerdict(verified: VerifierVerdict | undefined): VerifierVerdict["decision"] | typeof UNVERIFIED {
	return verified?.decision ?? UNVERIFIED;
}
