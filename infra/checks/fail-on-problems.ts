/**
 * Ends a check that found problems: each one on stderr, then `<check>: <count> <what>`, exit code 1.
 * Contract: returns only when `problems` is empty, so the caller prints its success line next.
 */
export function failOnProblems(check: string, problems: readonly string[], what: string): void {
	if (problems.length === 0) return;

	process.stderr.write(`${problems.join("\n")}\n${check}: ${problems.length} ${what}\n`);
	process.exit(1);
}
