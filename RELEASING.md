# Releasing

Versions, tags and `CHANGELOG.md` are written by [release-please](https://github.com/googleapis/release-please), never by hand.

## What release-please does

- `.github/workflows/release.yml` runs on every push to `dev` with a GitHub App token (`vars.BOT_CLIENT_ID`, `secrets.BOT_PRIVATE_KEY`); without the variable the job is skipped.
- It reads the Conventional Commits since the last release and opens or updates one release pull request (`chore: release <version>`) that bumps `package.json`, `.release-please-manifest.json`, the versions pinned in `action.yml`, `bin/khazad` and `.claude-plugin/plugin.json` and writes `CHANGELOG.md`.
- It also bumps the version in the `extra-files` of `release-please-config.json`: the CLI `action.yml` installs and the release tag in the `uses: axelhamil/khazad` examples of the docs, between `x-release-please-start-version` and `x-release-please-end` HTML comments. `check:package` fails on an example that pins another ref or that the next release would not bump.
- Sections come from `release-please-config.json`: Features, Bug Fixes, Performance, Refactor, Reverts; `docs`, `test`, `chore` and `ci` stay out of the changelog.
- Versioning: `bump-minor-pre-major` keeps breaking changes on the minor while in `0.x`; the first release is `0.1.0`.
- Merging the release pull request creates the tag `v<version>` and the GitHub release.

## Docs site

`.github/workflows/docs.yml` builds the site with `pnpm docs:build` and deploys it to GitHub Pages when a release is published (or by hand from `main`). Pull requests that touch docs only build it and upload the artifact, a dry run. Pages must be set to the "GitHub Actions" source once in the repository settings.

## Flow

1. Work lands on `dev` through squashed pull requests (see `CONTRIBUTING.md`).
2. release-please keeps one pull request `chore: release x.y.z` open against `dev`, updated on every push.
3. When it holds only dependency updates (`**deps:**` entries, no breaking change), the workflow turns auto-merge on and it publishes itself on green checks; otherwise the owner merges it. Merging it tags the pre-release, fast-forwards `main` to the release commit and publishes to npm: `main` only ever holds releases.

To preview the next release without touching GitHub:

```sh
npx release-please release-pr --dry-run --token "$(gh auth token)" --repo-url axelhamil/khazad --target-branch dev
```

## Repository rules

- `main` and the `v*` tags: only the release App creates or moves them, so `main` is always an ancestor of `dev` and equal to it right after a release.
- Releases are immutable: a published tag never moves, a mistake is fixed by the next version.
- GitHub reads `.github/dependabot.yml` on `main`: a change there waits for the next release.
- Updates merged by Dependabot join the release pull request at the daily run of `release.yml`, or at the next push to `dev`. An update of a shipped dependency is a `fix`, so it raises the version; tooling and CI updates do not, the package is the same without them.
- A Dependabot update that changes the output of Biome gets `biome migrate --write` and `pnpm fix` pushed on its pull request by the release App (`.github/workflows/dependabot.yml`), so it still merges itself. The App key has to be in the Dependabot secrets too (`BOT_CLIENT_ID`, `BOT_PRIVATE_KEY`): a run Dependabot triggers reads no Actions secret.

## Publishing to npm

The `publish` job of `.github/workflows/release.yml` runs when release-please creates a release, or when npm does not have the last one (an earlier run failed: the next run, daily at the latest, moves `main` and publishes). It checks out the tag, runs `pnpm check:package`, stages the package with `pnpm build:package` (`infra/checks/build-package.ts`: `apps/cli` bundled in one `khazad.js`, the OpenCode plugin in `opencode-plugin.js`, `bin/khazad`, `tools/agents/generated`, `docs/rules`, a manifest with the root version) and runs `npm publish` from `dist/package`. It has `id-token: write` and no npm token: npm exchanges the GitHub OIDC identity for a short lived publish credential and attaches provenance. `check:package` fails if `release.yml` loses `id-token: write` or mentions an npm token.

One time setup by the owner on npmjs.com (the first publish cannot work without it):

1. Make sure the package name `khazad` is free or owned by the owner; create it on npmjs.com if needed (a trusted publisher is configured in the package settings).
2. Package settings, Trusted publisher, GitHub Actions: Organization or user `axelhamil`, Repository `khazad`, Workflow filename `release.yml`, Environment name empty, Allowed actions: tick `npm publish`.
3. The configuration must complete its first successful publish within 2 days or it expires.
4. Then, Publishing access: "Require two-factor authentication and disallow tokens".

`package.json` `repository.url` must stay `git+https://github.com/axelhamil/khazad.git`, npm checks it against the repository.

To prove a package locally, never publish: `pnpm build:package`, then `cd dist/package && npm pack --dry-run`, and `sh scripts/install-smoke.sh <tarball>` on the packed file. The `install-smoke` job of CI does the same outside the checkout.
