export type ValueKind = "integer" | "numeric" | "text" | "boolean" | "date" | "timestamp" | "timestamptz" | "uuid";

const SMALLINT_MAX = 32767;
const INTEGER_MAX = 2147483647;

const KINDS: readonly { pattern: RegExp; kind: ValueKind }[] = [
	{ pattern: /^(smallint|integer|bigint)$/, kind: "integer" },
	{ pattern: /^(numeric|real|double precision)$/, kind: "numeric" },
	{ pattern: /^(text|citext|character varying|character|bpchar)$/, kind: "text" },
	{ pattern: /^boolean$/, kind: "boolean" },
	{ pattern: /^date$/, kind: "date" },
	{ pattern: /^timestamp without time zone$/, kind: "timestamp" },
	{ pattern: /^timestamp with time zone$/, kind: "timestamptz" },
	{ pattern: /^uuid$/, kind: "uuid" },
];

function baseName(type: string): string {
	return type
		.toLowerCase()
		.replace(/\(.*?\)/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

export function valueKindOf(type: string): ValueKind | undefined {
	const name = baseName(type);

	return KINDS.find(({ pattern }) => pattern.test(name))?.kind;
}

export function distinctCap(type: string, kind: ValueKind): number {
	if (kind === "boolean") return 2;

	const name = baseName(type);

	if (name === "smallint") return SMALLINT_MAX;

	return name === "integer" ? INTEGER_MAX : Number.MAX_SAFE_INTEGER;
}

export function valueSql(type: string, kind: ValueKind, key: string): string {
	switch (kind) {
		case "integer":
		case "numeric":
			return `(${key} + 1)::${type}`;
		case "text":
			return `('v' || ${key})::${type}`;
		case "boolean":
			return `(${key} % 2 = 0)`;
		case "date":
			return `(DATE '2000-01-01' + (${key})::int)`;
		case "timestamp":
			return `(TIMESTAMP '2000-01-01 00:00:00' + ${key} * INTERVAL '1 minute')::${type}`;
		case "timestamptz":
			return `(TIMESTAMPTZ '2000-01-01 00:00:00+00' + ${key} * INTERVAL '1 minute')::${type}`;
		case "uuid":
			return `md5((${key})::text)::uuid`;
	}
}
