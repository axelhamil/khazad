const OFFSET = 0x811c9dc5;
const PRIME = 0x01000193;

/**
 * 32-bit FNV-1a of a sequence of units, unsigned. Contract: the caller picks the units (UTF-8 bytes, UTF-16
 * code units) and keeps them, since index names and seed scripts must stay the same across runs.
 */
export function fnv1a(units: Iterable<number>): number {
	let hash = OFFSET;

	for (const unit of units) hash = Math.imul(hash ^ unit, PRIME);

	return hash >>> 0;
}
