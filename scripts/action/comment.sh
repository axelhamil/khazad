#!/bin/sh
# Posts the khazad comment on the pull request, or updates the one that carries the khazad marker.
# A token that cannot write (a fork pull request) degrades to a warning: the check itself still runs.
#   COMMENT_FILE, REPO_SLUG (owner/repo), PR_NUMBER, GH (gh binary, default gh), GH_TOKEN
set -u

GH="${GH:-gh}"
MARKER="<!-- khazad-report -->"

[ -f "${COMMENT_FILE:-}" ] || exit 0

warn() {
	echo "::warning::$1"
	exit 0
}

existing=$("$GH" api "repos/$REPO_SLUG/issues/$PR_NUMBER/comments" --paginate \
	--jq ".[] | select(.body | startswith(\"$MARKER\")) | .id" | head -n 1) ||
	warn "khazad could not list the pull request comments (read-only token on a fork?), no comment posted."

if [ -n "$existing" ]; then
	"$GH" api "repos/$REPO_SLUG/issues/comments/$existing" --method PATCH -F "body=@$COMMENT_FILE" >/dev/null ||
		warn "khazad could not update its comment, none posted."
	exit 0
fi

"$GH" api "repos/$REPO_SLUG/issues/$PR_NUMBER/comments" --method POST -F "body=@$COMMENT_FILE" >/dev/null ||
	warn "khazad could not post its comment (read-only token on a fork?), none posted."
