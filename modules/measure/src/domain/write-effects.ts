import { compareText } from "@packages/kit/values";

export interface RelationCounters {
	oid: number;
	relation: string;
	kind: "table" | "index" | "toast";
	inserted: number;
	updated: number;
	deleted: number;
	hotUpdated: number;
	blocks: number;
	scans: number;
}

export interface TableChanges {
	table: string;
	inserted: number;
	updated: number;
	deleted: number;
	hotUpdated: number;
}

export interface HeldLock {
	relation: string;
	storage: number;
	capturable: boolean;
}

export interface WriteEffects {
	changes: TableChanges[];
	blocks: number;
	scannedIndexes: number[];
	unseen: string[];
}

export function unseenWrites(before: HeldLock[], after: HeldLock[]): string[] {
	const keyOf = ({ relation, storage }: HeldLock) => `${storage} ${relation}`;
	const known = new Set(before.map(keyOf));

	const unseen = after.filter((lock) => !lock.capturable || !known.has(keyOf(lock)));

	return [...new Set(unseen.map(({ relation }) => relation))].sort(compareText);
}

export function effectsBetween(before: RelationCounters[], after: RelationCounters[]): Omit<WriteEffects, "unseen"> {
	const known = new Map(before.map((counters) => [counters.oid, counters]));
	const deltas = after.map((counters) => deltaOf(counters, known.get(counters.oid)));

	return {
		changes: deltas
			.filter((delta) => delta.kind === "table" && changedRows(delta) > 0)
			.map(({ relation, inserted, updated, deleted, hotUpdated }) => ({
				table: relation,
				inserted,
				updated,
				deleted,
				hotUpdated,
			}))
			.sort((a, b) => compareText(a.table, b.table)),
		blocks: deltas.reduce((total, { blocks }) => total + blocks, 0),
		scannedIndexes: deltas.filter(({ kind, scans }) => kind === "index" && scans > 0).map(({ oid }) => oid),
	};
}

export function changedRows({
	inserted,
	updated,
	deleted,
}: Pick<TableChanges, "inserted" | "updated" | "deleted">): number {
	return inserted + updated + deleted;
}

export function changesText(changes: TableChanges[]): string {
	if (changes.length === 0) return "no row";

	return changes
		.map(({ table, inserted, updated, deleted }) => {
			const counts = [
				[inserted, "inserted"],
				[updated, "updated"],
				[deleted, "deleted"],
			].flatMap(([count, verb]) => (count === 0 ? [] : [`${count} ${verb}`]));

			return `${table} ${counts.join(", ")}`;
		})
		.join("; ");
}

function deltaOf(after: RelationCounters, before: RelationCounters | undefined): RelationCounters {
	if (!before) return after;

	return {
		...after,
		inserted: after.inserted - before.inserted,
		updated: after.updated - before.updated,
		deleted: after.deleted - before.deleted,
		hotUpdated: after.hotUpdated - before.hotUpdated,
		blocks: after.blocks - before.blocks,
		scans: after.scans - before.scans,
	};
}
