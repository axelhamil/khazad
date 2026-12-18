#!/bin/sh
# Resolves the khazad command for the GitHub Action. Default: the version pinned by the action from npm.
# CLI_COMMAND (action input cli-command) replaces it, which is how a checkout or a version that is not on
# npm yet is run. Writes cli=<command> to GITHUB_OUTPUT.
#   VERSION, INSTALL_DIR, CLI_COMMAND (optional), NPM (npm binary, default npm), GITHUB_OUTPUT
set -eu

: "${VERSION:?VERSION is required}"
: "${INSTALL_DIR:?INSTALL_DIR is required}"
NPM="${NPM:-npm}"

if [ -n "${CLI_COMMAND:-}" ]; then
	echo "cli=$CLI_COMMAND" >>"${GITHUB_OUTPUT:-/dev/null}"
	exit 0
fi

mkdir -p "$INSTALL_DIR"
if ! "$NPM" install --prefix "$INSTALL_DIR" --no-audit --no-fund "khazad@$VERSION" >&2; then
	{
		echo "::error::khazad@$VERSION could not be installed from npm."
		echo "Check that this version is published (npm view khazad versions), pass another one with the version input,"
		echo "or run a checkout with the cli-command input (for example: bun path/to/apps/cli/src/main.ts)."
	} >&2
	exit 2
fi

echo "cli=$INSTALL_DIR/node_modules/.bin/khazad" >>"${GITHUB_OUTPUT:-/dev/null}"
