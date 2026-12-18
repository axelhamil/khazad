#!/usr/bin/env bash
set -euo pipefail

VERSIONS=(13 16 18 19)
PREFIX=khazad-test-pg
SUFFIX="${KHAZAD_TEST_CHECKOUT:+-$KHAZAD_TEST_CHECKOUT}"

image_exists() {
  docker image inspect "postgres:$1-alpine" >/dev/null 2>&1 || docker pull -q "postgres:$1-alpine" >/dev/null 2>&1
}

wait_ready() {
  for _ in $(seq 1 60); do
    if docker exec "$1" pg_isready -q -h 127.0.0.1 -U postgres 2>/dev/null; then return 0; fi
    sleep 0.5
  done
  echo "container $1 not ready" >&2
  return 1
}

up() {
  for v in "${VERSIONS[@]}"; do
    name="$PREFIX$v$SUFFIX"
    if ! image_exists "$v"; then echo "postgres:$v-alpine unavailable, skipped"; continue; fi
    if docker ps -a --format '{{.Names}}' | grep -qx "$name"; then docker rm -f "$name" >/dev/null; fi
    docker run -d --name "$name" \
      --tmpfs /var/lib/postgresql:rw \
      -e POSTGRES_PASSWORD=khazad -e POSTGRES_DB=khazad_test \
      -p 127.0.0.1::5432 \
      "postgres:$v-alpine" -c shared_preload_libraries=pg_stat_statements -c fsync=off >/dev/null
  done
  for v in "${VERSIONS[@]}"; do
    name="$PREFIX$v$SUFFIX"
    docker ps --format '{{.Names}}' | grep -qx "$name" || continue
    wait_ready "$name"
    port=$(docker port "$name" 5432/tcp | head -1 | sed 's/.*://')
    echo "$name postgres://postgres:khazad@127.0.0.1:$port/khazad_test"
  done
}

down() {
  for v in "${VERSIONS[@]}"; do
    name="$PREFIX$v$SUFFIX"
    if docker ps -a --format '{{.Names}}' | grep -qx "$name"; then docker rm -f "$name" >/dev/null && echo "removed $name"; fi
  done
}

case "${1:-}" in
  up) up ;;
  down) down ;;
  *) echo "usage: packages/test/pg.sh up|down" >&2; exit 2 ;;
esac
