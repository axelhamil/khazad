import { fitVisible, padVisible, visibleWidth } from "./ansi.ts";

const GAP = "  ";
const MIN_COLUMN = 12;
const NUMBER = /^[-+]?[\d,.]+( ?(ms|s|%|B|kB|MB|GB|TB|x))?$|^-$/;

/**
 * Aligned plain-text table, no colors, designed to be read by a model or a terminal.
 * Contract: every row is padded to the header width; numbers should be preformatted strings.
 */
export function plainTable(header: string[], rows: string[][]): string {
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

/** How a styled table paints its header and cuts a long cell. */
export interface TableStyle {
	header(text: string): string;
	label(text: string): string;
	lead(text: string): string;
	ellipsis: string;
}

/**
 * Table for a color terminal: numeric columns right aligned, cells measured without their colors, fitted
 * to `width`. Too wide: the longest columns are cut (never under 12 columns) with an ellipsis; still too
 * wide: one block per row, its first cell then `column  value` lines.
 */
export function styledTable(header: string[], rows: string[][], width: number, style: TableStyle): string {
	const natural = columnWidths(header, rows);
	const fitted = shrink(natural, width);

	if (!fitted) return stacked(header, rows, style);

	const numeric = header.map((_, column) => rows.length > 0 && rows.every((row) => NUMBER.test(row[column] ?? "")));
	const line = (cells: string[], paintCell: (text: string) => string) =>
		cells
			.map((cell, column) => {
				const fit = fitVisible(cell, fitted[column] ?? 0, style.ellipsis);

				return padVisible(paintCell(fit), fitted[column] ?? 0, numeric[column] ? "right" : "left");
			})
			.join(GAP)
			.trimEnd();

	return [line(header, style.header), ...rows.map((row) => line(row, (text) => text))].join("\n");
}

function columnWidths(header: string[], rows: string[][]): number[] {
	return header.map((title, column) =>
		Math.max(visibleWidth(title), ...rows.map((row) => visibleWidth(row[column] ?? ""))),
	);
}

function shrink(widths: number[], width: number): number[] | undefined {
	const total = (sizes: number[]) => sizes.reduce((sum, size) => sum + size, 0) + GAP.length * (sizes.length - 1);
	const sizes = [...widths];

	while (total(sizes) > width) {
		const widest = sizes.indexOf(Math.max(...sizes));
		const current = sizes[widest] ?? 0;

		if (current <= MIN_COLUMN) return undefined;

		sizes[widest] = Math.max(MIN_COLUMN, current - (total(sizes) - width));
	}

	return sizes;
}

function stacked(header: string[], rows: string[][], style: TableStyle): string {
	const labelWidth = Math.max(...header.slice(1).map((title) => visibleWidth(title)));

	return rows
		.map((row) => {
			const [first = "", ...rest] = row;
			const fields = rest.map(
				(cell, column) => `  ${padVisible(style.label(header[column + 1] ?? ""), labelWidth, "left")}  ${cell}`,
			);

			return [style.lead(first), ...fields].join("\n");
		})
		.join("\n");
}
