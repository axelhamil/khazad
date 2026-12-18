import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnvelope } from "../envelope.ts";
import { outputSchemas } from "../outputs.ts";
import { storedVerdict, UNVERIFIED, VerifierVerdictSchema } from "../verifier.ts";

const FIXTURE = join(import.meta.dir, "..", "..", "fixtures", "verify-run.json");

function verifyRun() {
	return outputSchemas.verify.parse(parseEnvelope(JSON.parse(readFileSync(FIXTURE, "utf8"))).result);
}

describe("sql-verifier verdict", () => {
	test("the verify fixture carries both the proposed and the verified verdict", () => {
		const run = verifyRun();

		expect(run.verdict.decision).toBe("reject");
		expect(run.verified?.decision).toBe("rejected");
	});

	test("a rejected or downgraded verdict without its counterexample is refused", () => {
		expect(VerifierVerdictSchema.safeParse({ decision: "rejected", reason: "slower" }).success).toBe(false);
		expect(VerifierVerdictSchema.safeParse({ decision: "downgraded", reason: "slower" }).success).toBe(false);
		expect(VerifierVerdictSchema.safeParse({ decision: "confirmed", reason: "held" }).success).toBe(true);
	});

	test("the stored verdict is the verifier's, not the proposer's", () => {
		expect(storedVerdict(verifyRun().verified)).toBe("rejected");
		expect(storedVerdict({ decision: "confirmed", reason: "held" })).toBe("confirmed");
	});

	test("a proposal without a verifier verdict is stored unverified", () => {
		expect(storedVerdict(undefined)).toBe(UNVERIFIED);
	});
});
