import { quoteIdentifier } from "@packages/kit/sql-text";
import type { Candidate } from "./candidates.ts";

const PREFIX = "khazad_adv";
const MAX_IDENTIFIER_BYTES = 63;
const HASH_LENGTH = 8;
const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

/**
 * Name of the index a candidate creates: `khazad_adv_<table>_<col>[_desc]...`, the table without its
 * schema. Longer than PostgreSQL's 63 bytes, it is cut and ends with `_` and 8 hex digits of a hash of the
 * full name, so two long candidates never share a name and the same candidate always gets the same one.
 */
export function indexName(candidate: Candidate): string {
	const relation = candidate.table.slice(candidate.table.indexOf(".") + 1);
	const columns = candidate.columns.map((column) => (column.order === "desc" ? `${column.name}_desc` : column.name));
	const full = [PREFIX, relation, ...columns].join("_");

	if (byteLength(full) <= MAX_IDENTIFIER_BYTES) return full;

	return `${cutToBytes(full, MAX_IDENTIFIER_BYTES - HASH_LENGTH - 1)}_${fnv1a(full)}`;
}

/** `CREATE INDEX "name" ON "schema"."table" ("col" [DESC], ...)`, every identifier quoted. */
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

function fnv1a(text: string): string {
	let hash = FNV_OFFSET;

	for (const byte of new TextEncoder().encode(text)) hash = Math.imul(hash ^ byte, FNV_PRIME) >>> 0;

	return hash.toString(16).padStart(HASH_LENGTH, "0");
}
