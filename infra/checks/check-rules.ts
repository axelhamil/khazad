import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ficheProblems } from "@packages/contract/rule-fiches";
import { RULE_IDS } from "@packages/contract/rule-ids";
import { failOnProblems } from "./fail-on-problems.ts";

/**
 * The problems of the rule catalog in `dir` against `ruleIds`: a rule id with no fiche, a fiche with
 * no rule id, a fiche that does not follow the shared structure. Empty when the catalog is sound.
 */
function catalogProblems(dir: string, ruleIds: readonly string[]): string[] {
	const files = Object.fromEntries(
		readdirSync(dir)
			.filter((name) => name.endsWith(".md"))
			.map((name) => [name.slice(0, -".md".length), readFileSync(join(dir, name), "utf8")]),
	);

	return ficheProblems(ruleIds, files);
}

if (import.meta.main) {
	const problems = catalogProblems(join(import.meta.dir, "..", "..", "docs", "rules"), RULE_IDS);

	failOnProblems("check:rules", problems, "problems in docs/rules");
	process.stdout.write("check:rules: every rule id has one well formed fiche in docs/rules\n");
}
