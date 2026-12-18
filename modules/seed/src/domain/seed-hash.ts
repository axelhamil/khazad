const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

export function hashText(text: string): number {
	let hash = FNV_OFFSET;

	for (let index = 0; index < text.length; index++) {
		hash ^= text.charCodeAt(index);
		hash = Math.imul(hash, FNV_PRIME);
	}

	return hash >>> 0;
}

export function nextPrimeAbove(start: number): number {
	let candidate = start + 1;

	while (!isPrime(candidate)) candidate++;

	return candidate;
}

function isPrime(value: number): boolean {
	if (value < 2) return false;

	if (value % 2 === 0) return value === 2;

	for (let divisor = 3; divisor * divisor <= value; divisor += 2) if (value % divisor === 0) return false;

	return true;
}
