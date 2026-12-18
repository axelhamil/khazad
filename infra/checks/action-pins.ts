/** A markdown file of the repo: its path from the root and its text. */
export interface Doc {
	path: string;
	text: string;
}

const ACTION = "axelhamil/khazad@";
const PIN = new RegExp(String.raw`${ACTION}([\w.-]*\w)`, "g");
const VERSION_BLOCK = /x-release-please-start-version[\s\S]*?x-release-please-end/g;

/**
 * Problems of the GitHub Action examples a reader copies from `docs`: a ref other than the released
 * `v<version>` tag (the action has no moving tag), or one the next release would leave behind, because
 * the file is not among `bumpedPaths` (the `extra-files` of release-please) or the example sits outside
 * an `x-release-please-start-version` block.
 */
export function actionPinProblems(docs: readonly Doc[], version: string, bumpedPaths: readonly string[]): string[] {
	return docs
		.filter((doc) => doc.text.includes(ACTION))
		.flatMap((doc) => [...wrongRefs(doc, `v${version}`), ...unbumped(doc, bumpedPaths)]);
}

function wrongRefs({ path, text }: Doc, tag: string): string[] {
	return text
		.split("\n")
		.flatMap((line, index) =>
			[...line.matchAll(PIN)]
				.filter(([, ref]) => ref !== tag)
				.map(([pin]) => `${path}:${index + 1} pins ${pin}, the released tag is ${tag}`),
		);
}

function unbumped({ path, text }: Doc, bumpedPaths: readonly string[]): string[] {
	if (!bumpedPaths.includes(path))
		return [`${path} quotes ${ACTION} but is not in extra-files of release-please-config.json`];

	if (text.replace(VERSION_BLOCK, "").includes(ACTION))
		return [`${path} quotes ${ACTION} outside an x-release-please version block`];

	return [];
}
