export interface ScaledStatement {
	fingerprint: string;
	sql: string;
	counts: number[];
	location?: { file: string; line: number };
}

export function scalesWithData(statement: ScaledStatement): boolean {
	const first = statement.counts[0] ?? 0;
	const last = statement.counts.at(-1) ?? 0;

	return last > 1 && last > first;
}
