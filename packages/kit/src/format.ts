/**
 * Aligned plain-text table, no colors, designed to be read by a model or a terminal.
 * Contract: every row is padded to the header width; numbers should be preformatted strings.
 */
export function table(header: string[], rows: string[][]): string {
	const widths = header.map((title, column) =>
		Math.max(title.length, ...rows.map((row) => (row[column] ?? "").length)),
	);
	const line = (cells: string[]) =>
		cells
			.map((cell, column) => cell.padEnd(widths[column] ?? 0))
			.join("  ")
			.trimEnd();

	return [line(header), ...rows.map(line)].join("\n");
}

/** Section title followed by its body, separated from the previous section by a blank line. */
export function section(title: string, body: string): string {
	return `\n## ${title}\n${body}`;
}

/** Milliseconds with a precision that stays readable from 0.01 ms to minutes. */
export function ms(value: number | undefined): string {
	if (value === undefined) return "-";

	if (value >= 1000) return `${(value / 1000).toFixed(2)} s`;

	if (value >= 10) return `${value.toFixed(1)} ms`;

	return `${value.toFixed(3)} ms`;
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

/** Shortens a value to `max` characters with an ellipsis, collapsing whitespace. */
export function truncate(value: string, max: number): string {
	const flat = value.replace(/\s+/g, " ").trim();

	return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}
