const TRAILING_COMMENT = /\/\*((?:[^*]|\*(?!\/))*)\*\/\s*;?\s*$/;
const TAG = /([^=,\s]+)='((?:[^'\\]|\\.)*)'/g;

export function sqlCommentTags(query: string): Record<string, string> | undefined {
	const comment = TRAILING_COMMENT.exec(query)?.[1];

	if (comment === undefined) return undefined;

	const tags = [...comment.matchAll(TAG)].map(([, key = "", value = ""]) => [decoded(key), decoded(value)]);

	return tags.length > 0 ? Object.fromEntries(tags) : undefined;
}

function decoded(text: string): string {
	const unescaped = text.replace(/\\(.)/g, "$1");

	try {
		return decodeURIComponent(unescaped);
	} catch {
		return unescaped;
	}
}
