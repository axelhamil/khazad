export interface CallSite {
	file: string;
	line: number;
}

const FRAME = /(?:\(|at )([^()]+):(\d+):\d+\)?$/;
const ABSOLUTE = /^(?:\/|[A-Za-z]:[\\/])/;
const LIBRARY = /[\\/](?:node_modules|drizzle-orm)[\\/]/;

export function userFrame(stack: string, ownFile: string): CallSite | undefined {
	return stack
		.split("\n")
		.slice(1)
		.map(parseFrame)
		.find((frame) => frame !== undefined && isUserFile(frame.file, ownFile));
}

function parseFrame(text: string): CallSite | undefined {
	const match = FRAME.exec(text.trim());
	const file = match?.[1]?.replace(/^file:\/\//, "");
	const line = Number(match?.[2]);

	if (!file || !Number.isInteger(line)) return undefined;

	return { file, line };
}

function isUserFile(file: string, ownFile: string): boolean {
	return ABSOLUTE.test(file) && !LIBRARY.test(file) && file !== ownFile;
}
