import { distinctCap, type ValueKind, valueKindOf } from "./column-type.ts";
import { hashText, nextPrimeAbove } from "./seed-hash.ts";

export interface ColumnStats {
	name: string;
	type: string;
	nullFrac: number;
	nDistinct: number;
	correlation: number;
	mcv: { freqs: number[]; values?: string[] } | null;
}

interface Placement {
	multiplier: number;
	offset: number;
}

export interface PoolKey {
	shape: "pool";
	distinct: number;
	bands: number[];
	allValuesCommon: boolean;
}

type KeyPlan = { shape: "sequence" } | { shape: "ordered"; distinct: number; descending: boolean } | PoolKey;

export interface ColumnPlan {
	name: string;
	type: string;
	kind: ValueKind;
	placement: Placement;
	nullRows: number;
	key: KeyPlan;
	literals: string[];
}

export interface PlanContext {
	rows: number;
	seed: string;
	table: string;
	referencedRows: number | undefined;
}

const ORDERED_CORRELATION = 0.9;
const PLACEMENT_SPREAD = 90_000_000;
const MIN_PRIME_BASE = 1000;

export function planColumn(column: ColumnStats, context: PlanContext): ColumnPlan | undefined {
	const kind = valueKindOf(column.type);

	if (!kind) return undefined;

	const { rows } = context;
	const nullRows = Math.min(rows, Math.round(column.nullFrac * rows));
	const present = rows - nullRows;
	const referenced = context.referencedRows !== undefined;

	return {
		name: column.name,
		type: column.type,
		kind,
		placement: placementOf(context, column.name),
		nullRows,
		key: keyPlan(column, context, kind, present),
		literals: referenced ? [] : (column.mcv?.values ?? []),
	};
}

function placementOf({ seed, table, rows }: PlanContext, column: string): Placement {
	const hash = hashText(`${seed}:${table}:${column}`);
	const base = Math.max(rows, MIN_PRIME_BASE) + 1 + (hash % PLACEMENT_SPREAD);

	return { multiplier: nextPrimeAbove(base), offset: hashText(`${column}:${table}:${seed}`) % rows };
}

function keyPlan(column: ColumnStats, context: PlanContext, kind: ValueKind, present: number): KeyPlan {
	const referenced = context.referencedRows !== undefined;

	if (!referenced && column.nDistinct === -1) return { shape: "sequence" };

	const distinct = distinctOf(column, context, kind);

	if (Math.abs(column.correlation) >= ORDERED_CORRELATION)
		return { shape: "ordered", distinct, descending: column.correlation < 0 };

	return poolPlan(column, distinct, present, referenced);
}

function distinctOf(column: ColumnStats, { rows, referencedRows }: PlanContext, kind: ValueKind): number {
	const stated = column.nDistinct < 0 ? Math.round(-column.nDistinct * rows) : column.nDistinct;
	const wanted = stated === 0 ? rows : stated;
	const cap = Math.min(rows, referencedRows ?? Number.POSITIVE_INFINITY, distinctCap(column.type, kind));

	return Math.max(1, Math.min(wanted, cap));
}

function poolPlan(column: ColumnStats, distinct: number, present: number, referenced: boolean): PoolKey {
	const freqs = referenced ? [] : (column.mcv?.freqs ?? []).slice(0, Math.max(0, distinct));
	const nonNull = 1 - column.nullFrac;
	const bands = cumulative(freqs, nonNull, present);

	return { shape: "pool", distinct, bands, allValuesCommon: bands.length >= distinct };
}

function cumulative(freqs: number[], nonNull: number, present: number): number[] {
	if (nonNull <= 0) return [];

	let total = 0;

	return freqs.map((freq) => {
		total += freq / nonNull;

		return Math.min(present, Math.round(total * present));
	});
}
