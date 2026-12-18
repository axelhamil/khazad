import { fnv1a } from "@packages/kit/fnv1a";

export function hashText(text: string): number {
	return fnv1a(Array.from({ length: text.length }, (_, index) => text.charCodeAt(index)));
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
