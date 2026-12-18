#!/bin/sh
# Runs khazad for the GitHub Action: investigate each Drizzle snippet (a JSON run for the PR comment, a
# SARIF run for code scanning), optionally audit, and keep the worst exit code without stopping, so the
# action can still upload and comment before it fails the job. Inputs come from the environment:
#   KHAZAD     command that runs khazad (a path, or e.g. "bun apps/cli/src/main.ts")
#   SNIPPETS   whitespace separated Drizzle snippet paths, relative to the working directory
#   REPO       package dir that depends on drizzle-orm (--repo)
#   FAIL_ON    value of --fail-on (new, any, none or rule ids)
#   AUDIT      true to also run `khazad audit`
#   SARIF      true to write SARIF files
#   CONFIG     optional --config file
#   OUT_DIR    where run-N.json, sarif/run-N.sarif and comment.md go
#   GITHUB_OUTPUT  receives exit-code=, comment-file=, sarif-dir=
set -u

: "${KHAZAD:?KHAZAD is required}"
: "${OUT_DIR:?OUT_DIR is required}"
FAIL_ON="${FAIL_ON:-new}"
REPO="${REPO:-.}"
COMMENT_CAP=60000
worst=0

khazad() {
	eval "$KHAZAD"' "$@" ${CONFIG:+--config "$CONFIG"}'
}

keep_worst() {
	[ "$1" -gt "$worst" ] && worst="$1"
}

investigate_snippet() {
	snippet="$1"
	n="$2"
	json="$OUT_DIR/run-$n.json"

	khazad investigate --drizzle "$snippet" --repo "$REPO" --run --json --fail-on "$FAIL_ON" >"$json"
	code=$?
	keep_worst "$code"
	[ "$code" -lt 2 ] && printf '%s\n' "$json" >>"$OUT_DIR/rendered.list"

	[ "${SARIF:-}" = "true" ] || return 0

	mkdir -p "$OUT_DIR/sarif"
	khazad investigate --drizzle "$snippet" --repo "$REPO" --run --sarif --fail-on "$FAIL_ON" >"$OUT_DIR/sarif/run-$n.sarif"
	keep_worst "$?"
}

render_comment() {
	[ -s "$OUT_DIR/rendered.list" ] || return 0

	first=1
	while read -r json; do
		if [ "$first" = 1 ]; then
			khazad report "$json" --format pr-comment >"$OUT_DIR/comment.md"
			first=0
		else
			khazad report "$json" --format pr-comment | sed 1d >>"$OUT_DIR/comment.md"
		fi
	done <"$OUT_DIR/rendered.list"

	cap_comment
}

cap_comment() {
	[ "$(wc -c <"$OUT_DIR/comment.md")" -le "$COMMENT_CAP" ] && return 0

	head -c "$COMMENT_CAP" "$OUT_DIR/comment.md" >"$OUT_DIR/comment.cut"
	printf '\n\n_Comment cut at %s bytes, the full run is in the job log._\n' "$COMMENT_CAP" >>"$OUT_DIR/comment.cut"
	mv "$OUT_DIR/comment.cut" "$OUT_DIR/comment.md"
}

rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR"

printf '%s\n' "${SNIPPETS:-}" | tr -s ' \t' '\n' | grep -v '^$' >"$OUT_DIR/snippets.list"

n=0
while read -r snippet; do
	n=$((n + 1))
	investigate_snippet "$snippet" "$n"
done <"$OUT_DIR/snippets.list"

if [ "${AUDIT:-false}" = "true" ]; then
	khazad audit --repo "$REPO" --fail-on "$FAIL_ON"
	keep_worst "$?"
fi

render_comment

{
	echo "exit-code=$worst"
	[ -f "$OUT_DIR/comment.md" ] && echo "comment-file=$OUT_DIR/comment.md"
	[ -d "$OUT_DIR/sarif" ] && echo "sarif-dir=$OUT_DIR/sarif"
} >>"${GITHUB_OUTPUT:-/dev/null}"
exit 0
