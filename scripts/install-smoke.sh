#!/bin/sh
# Installs the packed khazad tarball into an empty project outside any checkout and runs it the way
# a user would: npx help, a rule fiche, a copy mode install of the agents, and the MCP server from a client.
#   sh scripts/install-smoke.sh /path/to/khazad-x.y.z.tgz
set -eu

tarball=$(realpath "$1")
repo=$(realpath "$(dirname "$0")/..")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

cd "$work"
npm init -y >/dev/null
npm install --no-audit --no-fund "$tarball"

npx --no-install khazad --help | grep -q "install"
npx --no-install khazad rules | grep -q "seq_scan"

for harness in claude opencode codex; do
	npx --no-install khazad install --harness "$harness" --dir "$work/$harness" --commands-dir "$work/$harness" --copy | grep -q "copied"
done

test -f "$work/claude/sql-optimizer.md"
node_modules/khazad/bin/khazad --help | grep -q "install"
bun -e 'const { default: plugin } = await import("khazad"); if (plugin.id !== "khazad") process.exit(1)'
bun "$repo/infra/checks/mcp-smoke.ts" "$work"
echo "install smoke passed"
