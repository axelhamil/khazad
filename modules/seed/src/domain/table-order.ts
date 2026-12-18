export interface TableNode {
	key: string;
	references: string[];
}

export interface TableOrder {
	ordered: string[];
	cyclic: string[];
}

export function orderByForeignKeys(nodes: TableNode[]): TableOrder {
	const known = new Set(nodes.map(({ key }) => key));
	const pending = new Map(
		nodes.map(({ key, references }) => [key, new Set(references.filter((ref) => ref !== key && known.has(ref)))]),
	);
	const ordered: string[] = [];

	while (pending.size > 0) {
		const ready = [...pending].filter(([, waiting]) => waiting.size === 0).map(([key]) => key);

		if (ready.length === 0) break;

		for (const key of ready) release(pending, key);

		ordered.push(...ready);
	}

	return { ordered, cyclic: [...pending.keys()] };
}

function release(pending: Map<string, Set<string>>, key: string): void {
	pending.delete(key);

	for (const waiting of pending.values()) waiting.delete(key);
}
