import { fnv1a } from "@packages/kit/fnv1a";
import { quoteIdentifier } from "@packages/kit/sql-text";
import type { Candidate } from "./candidates.ts";

const PREFIX = "khazad_adv";
const MAX_IDENTIFIER_BYTES = 63;
const HASH_LENGTH = 8;

export function indexName(candidate: Candidate): string {
	const relation = candidate.table.slice(candidate.table.indexOf(".") + 1);
	const columns = candidate.columns.map((column) => (column.order === "desc" ? `${column.name}_desc` : column.name));
	const full = [PREFIX, relation, ...columns].join("_");

	if (byteLength(full) <= MAX_IDENTIFIER_BYTES) return full;

	const hash = fnv1a(new TextEncoder().encode(full)).toString(16).padStart(HASH_LENGTH, "0");

	return `${cutToBytes(full, MAX_IDENTIFIER_BYTES - HASH_LENGTH - 1)}_${hash}`;
}

export function indexDdl(candidate: Candidate): string {
	const [schema = "", relation = ""] = candidate.table.split(/\.(.*)/s);
	const keys = candidate.columns.map(
		(column) => `${quoteIdentifier(column.name)}${column.order === "desc" ? " DESC" : ""}`,
	);

	return `CREATE INDEX ${quoteIdentifier(indexName(candidate))} ON ${quoteIdentifier(schema)}.${quoteIdentifier(relation)} (${keys.join(", ")})`;
}

function byteLength(text: string): number {
	return new TextEncoder().encode(text).length;
}

function cutToBytes(text: string, max: number): string {
	let cut = "";

	for (const character of text) {
		if (byteLength(cut + character) > max) break;

		cut += character;
	}

	return cut;
}
