#!/bin/sh
# Installs khazad with Bun, then runs `khazad install` with the arguments given here.
#   sh install.sh --harness claude
# KHAZAD_VERSION picks a version or dist-tag (default: latest).
set -eu

MIN_BUN="1.4.4"

fail() {
	echo "khazad install: $1" >&2
	exit 1
}

command -v bun >/dev/null 2>&1 || fail "Bun $MIN_BUN or later is required: https://bun.sh"

bun_version=$(bun --version)
oldest=$(printf '%s\n%s\n' "$MIN_BUN" "$bun_version" | sort -V | head -n 1)
[ "$oldest" = "$MIN_BUN" ] || fail "Bun $bun_version is too old, $MIN_BUN or later is required"

bun add --global "khazad@${KHAZAD_VERSION:-latest}"

exec "$(bun pm bin --global)/khazad" install "$@"
