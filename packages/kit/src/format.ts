/** Milliseconds with a precision that stays readable from 0.01 ms to minutes. */
export function ms(value: number | undefined): string {
	if (value === undefined) return "-";

	if (value >= 1000) return `${(value / 1000).toFixed(2)} s`;

	if (value >= 10) return `${value.toFixed(1)} ms`;

	return `${value.toFixed(3)} ms`;
}

/** `n_distinct` of `pg_stats`: `-` when unknown, a negative value is a share of the rows, else a count. */
export function distinctCount(value: number | undefined): string {
	if (value === undefined) return "-";

	return value < 0 ? `${(-value * 100).toFixed(1)} % of rows` : int(value);
}

/** Integer with thousands separators. */
export function int(value: number | undefined): string {
	if (value === undefined) return "-";

	return Math.round(value).toLocaleString("en-US");
}

/** Ratio in [0, 1] as a percentage. */
export function pct(ratio: number | undefined): string {
	if (ratio === undefined || Number.isNaN(ratio)) return "-";

	return `${(ratio * 100).toFixed(1)} %`;
}

/** Signed percentage change from `before` to `after`. */
export function delta(before: number, after: number): string {
	if (before === 0) return after === 0 ? "0 %" : "new";

	const change = ((after - before) / before) * 100;
	const sign = change > 0 ? "+" : "";

	return `${sign}${change.toFixed(1)} %`;
}

/** Byte count in B, kB, MB or GB. */
export function bytes(value: number | undefined): string {
	if (value === undefined) return "-";

	const units = ["B", "kB", "MB", "GB", "TB"];
	let size = value;
	let unit = 0;

	while (size >= 1024 && unit < units.length - 1) {
		size /= 1024;
		unit += 1;
	}

	return `${size.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

/** Age in seconds as a compact duration (45s, 12m, 3h, 5d), "never" when undefined. */
export function age(seconds: number | undefined): string {
	if (seconds === undefined) return "never";

	if (seconds < 60) return `${Math.round(seconds)}s`;

	if (seconds < 3600) return `${Math.round(seconds / 60)}m`;

	if (seconds < 86400) return `${Math.round(seconds / 3600)}h`;

	return `${Math.round(seconds / 86400)}d`;
}

/** How long ago, from an age in seconds (`3h ago`), "never" when undefined. */
export function ago(seconds: number | undefined): string {
	return seconds === undefined ? "never" : `${age(seconds)} ago`;
}

/** Shortens a value to `max` characters with an ellipsis, collapsing whitespace. */
export function truncate(value: string, max: number): string {
	const flat = value.replace(/\s+/g, " ").trim();

	return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}
