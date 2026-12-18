import type { Hex } from "./ansi.ts";

/**
 * The README hero's palette: slate lines in the dark, one amber lantern. Frost carries what matters,
 * slate what explains, deep slate the structure; amber marks what is alive or chosen (spinner, winner).
 * Green, red and amber verdicts are tuned to sit next to them on a dark background.
 */
export const PALETTE = {
	frost: "#DCE8FF",
	slate: "#8A9BC2",
	deep: "#2E3F66",
	amber: "#F2B45A",
	green: "#7CC9A0",
	red: "#EE7A6B",
	ink: "#101828",
} as const satisfies Record<string, Hex>;

/** Glyphs with their ASCII fallback, picked once per terminal. */
export interface Glyphs {
	rule: string;
	bar: string;
	barEdge: string;
	partial: readonly string[];
	bullet: string;
	marker: string;
	separator: string;
	ellipsis: string;
	spinner: readonly string[];
	box: {
		topLeft: string;
		topRight: string;
		bottomLeft: string;
		bottomRight: string;
		horizontal: string;
		vertical: string;
	};
}

const UNICODE: Glyphs = {
	rule: "─",
	bar: "█",
	barEdge: "━",
	partial: ["", "▏", "▎", "▍", "▌", "▋", "▊", "▉"],
	bullet: "●",
	marker: "◆",
	separator: "›",
	ellipsis: "…",
	spinner: ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"],
	box: { topLeft: "╭", topRight: "╮", bottomLeft: "╰", bottomRight: "╯", horizontal: "─", vertical: "│" },
};

const ASCII: Glyphs = {
	rule: "-",
	bar: "#",
	barEdge: "=",
	partial: [""],
	bullet: "*",
	marker: "*",
	separator: ">",
	ellipsis: "~",
	spinner: ["|", "/", "-", "\\"],
	box: { topLeft: "+", topRight: "+", bottomLeft: "+", bottomRight: "+", horizontal: "-", vertical: "|" },
};

/** Box drawing, block and braille glyphs on a UTF-8 terminal, plain ASCII otherwise. */
export function glyphsFor(unicode: boolean): Glyphs {
	return unicode ? UNICODE : ASCII;
}
