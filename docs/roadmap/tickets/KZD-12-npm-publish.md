# KZD-12 npm trusted publishing of the CLI, npx and install script

Epic E6 Distribution. Size M. Phase 2.

## Why

Everything installs from a checkout today: `pnpm install` plus Bun. `tools/` is not published, so copy mode fails outside a checkout (a P0 deferred minor), and the roadmap defers OIDC publishing (gap 6). Users and the GitHub Action need `npx khazad`.

## Scope

- Publishable `khazad` package: bin, `tools/agents` and `docs/rules` included, runtime requirement stated (Bun) or a bundled output, decided in the plan.
- release-please publishes to npm via trusted publishing OIDC in the existing `release.yml`; no version or tag by hand, manifest `0.0.0` kept.
- One-line install script (`curl | sh`) that checks Bun, installs the package, runs `khazad install`; the script is short, readable and checksum-pinned.
- `npm pack` dry-run check in CI; install smoke job (install the packed tarball in a clean container and run `khazad --help` and `khazad install` copy mode).

## Out of scope

- Windows installer
- Homebrew or other package managers

## Acceptance criteria

- [x] CI job `install-smoke` passes on the packed tarball outside a checkout, including `agents install --copy`.
- [x] `npm pack --dry-run` lists `tools/agents` and `docs/rules` and excludes tests, fixtures and `.superpowers`.
- [x] `release.yml` publishes with `id-token: write` and no npm token secret (grep check).
- [x] Install script passes `shellcheck` and a test running it in a container with a stub registry.
- [x] Full chain green: `pnpm check`, `pnpm type-check`, `pnpm test`, `pnpm check:boundaries`, `pnpm check:duplication`, `pnpm check:unused`, `pnpm check:kit-jsdoc`, `pnpm check:agents`, `pnpm bench:run`.

## Depends on

- KZD-23: leak-guard and CHANGELOG first so the first published artifact is clean

## Touches

`apps/cli/package.json`, `.github/workflows/`, new `scripts/install.sh`, `infra/checks`.

## Risks and notes

- Packages ship TS source and nothing builds: Bun-only runtime is a deliberate cost, state it in the README.
- First OIDC publish needs the npm package and trusted publisher configured by the owner: out of the agent's reach, flag it.
- Execution: write an implementation plan first; this ticket carries no implementation plan.
