interface ColumnType {
	base: string;
	modifiers: number[];
}

const SYNONYMS: Record<string, string> = {
	"character varying": "varchar",
	char: "bpchar",
	character: "bpchar",
	int: "integer",
	int4: "integer",
	int8: "bigint",
	int2: "smallint",
	decimal: "numeric",
};

const TEXT_TYPES = new Set(["varchar", "text"]);

export function normalizeType(text: string): string {
	return text
		.toLowerCase()
		.replaceAll('"', "")
		.replace(/\s+/g, " ")
		.replace(/\s*([(),])\s*/g, "$1")
		.trim();
}

export function isBinaryCoercible(from: string | undefined, to: string): boolean {
	if (from === undefined) return false;

	const before = parseType(from);
	const after = parseType(to);

	if (sameType(before, after)) return true;

	if (TEXT_TYPES.has(before.base) && TEXT_TYPES.has(after.base)) return widensText(before, after);

	if (before.base === "numeric" && after.base === "numeric") return widensNumeric(before, after);

	return false;
}

function parseType(text: string): ColumnType {
	const normalized = normalizeType(text);
	const match = /^([^(]+?)(?:\(([^)]*)\))?$/.exec(normalized);
	const name = match?.[1] ?? normalized;
	const modifiers = (match?.[2] ?? "")
		.split(",")
		.filter((item) => item !== "")
		.map(Number);

	return { base: SYNONYMS[name] ?? name, modifiers };
}

function sameType(before: ColumnType, after: ColumnType): boolean {
	return before.base === after.base && before.modifiers.join(",") === after.modifiers.join(",");
}

function widensText(before: ColumnType, after: ColumnType): boolean {
	if (after.base === "text" || after.modifiers.length === 0) return true;

	const [oldLength] = before.modifiers;
	const [newLength = 0] = after.modifiers;

	return before.base === "varchar" && oldLength !== undefined && newLength >= oldLength;
}

function widensNumeric(before: ColumnType, after: ColumnType): boolean {
	if (after.modifiers.length === 0) return true;

	const [oldPrecision, oldScale = 0] = before.modifiers;
	const [newPrecision = 0, newScale = 0] = after.modifiers;

	return oldPrecision !== undefined && newScale === oldScale && newPrecision >= oldPrecision;
}
