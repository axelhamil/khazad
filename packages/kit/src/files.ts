import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** `from` and the directories above it, closest first, up to `stop` included, else to the filesystem root. */
export function ancestors(from: string, stop?: string): string[] {
	const list = [from];
	let current = from;

	while (current !== stop && dirname(current) !== current) {
		current = dirname(current);
		list.push(current);
	}

	return list;
}

/**
 * Writes a file through a temp file next to it and a rename, so a reader or a crash never meets half of it.
 * Contract: creates the missing directories.
 */
export function writeAtomic(path: string, text: string): void {
	mkdirSync(dirname(path), { recursive: true });

	const temp = `${path}.${process.pid}.tmp`;

	writeFileSync(temp, text);
	renameSync(temp, path);
}

/** `writeAtomic` of a value as tab indented JSON with a final newline, the format of the files khazad keeps. */
export function writeJson(path: string, value: unknown): void {
	writeAtomic(path, `${JSON.stringify(value, null, "\t")}\n`);
}
