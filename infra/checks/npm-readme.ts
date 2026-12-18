const REPOSITORY = "axelhamil/khazad";

const FENCED_BLOCK = /(^```[\s\S]*?^```)/m;
const BARE_VIDEO = /^https:\/\/github\.com\/user-attachments\/assets\/\S+$/gm;
const POSTER = /docs\/assets\/[\w-]+\.png/;
const RELATIVE = String.raw`(?![a-z][a-z0-9+.-]*:|#)(?:\./)?`;
const IMAGE_TARGETS = new RegExp(String.raw`((?:src|srcset)="|!\[[^\]]*\]\()${RELATIVE}`, "g");
const LINK_TARGETS = new RegExp(String.raw`(href="|\]\()${RELATIVE}`, "g");

/**
 * The repo README as npm can show it: npm has no file tree to resolve a relative path against and plays
 * no bare video URL, so targets are pinned to the `v<version>` tag and each video becomes its poster.
 * Throws on a video with no `docs/assets/*.png` named after it, rather than publishing a bare URL.
 */
export function npmReadme(readme: string, version: string): string {
	const tag = `v${version}`;

	return withPosters(readme)
		.split(FENCED_BLOCK)
		.map((part) => (part.startsWith("```") ? part : pinTargets(part, tag)))
		.join("");
}

function withPosters(readme: string): string {
	return readme.replace(BARE_VIDEO, (url: string, offset: number) => {
		const poster = POSTER.exec(readme.slice(offset))?.[0];

		if (!poster) throw new Error(`no poster in docs/assets follows the video ${url}`);

		return `[![Watch the demo video](${poster})](${url})`;
	});
}

function pinTargets(markdown: string, tag: string): string {
	return markdown
		.replace(IMAGE_TARGETS, `$1https://raw.githubusercontent.com/${REPOSITORY}/${tag}/`)
		.replace(LINK_TARGETS, `$1https://github.com/${REPOSITORY}/blob/${tag}/`);
}
