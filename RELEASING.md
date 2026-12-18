# Releasing

Versions, tags and `CHANGELOG.md` are written by [release-please](https://github.com/googleapis/release-please), never by hand.

## What release-please does

- `.github/workflows/release.yml` runs on every push to `main` with a GitHub App token (`vars.BOT_CLIENT_ID`, `secrets.BOT_PRIVATE_KEY`); without the variable the job is skipped.
- It reads the Conventional Commits since the last release and opens or updates one release pull request (`chore: release <version>`) that bumps `package.json`, `.release-please-manifest.json` and writes `CHANGELOG.md`.
- Sections come from `release-please-config.json`: Features, Bug Fixes, Performance, Refactor, Reverts; `docs`, `test`, `chore` and `ci` stay out of the changelog.
- Versioning: `bump-minor-pre-major` keeps breaking changes on the minor while in `0.x`; the first release is `0.1.0`.
- Merging the release pull request creates the tag `v<version>` and the GitHub release.

## Docs site

`.github/workflows/docs.yml` builds the site with `pnpm docs:build` and deploys it to GitHub Pages when a release is published (or by hand from `main`). Pull requests that touch docs only build it and upload the artifact, a dry run. Pages must be set to the "GitHub Actions" source once in the repository settings.

## Flow

1. Work lands on `dev` through squashed pull requests (see `CONTRIBUTING.md`).
2. `dev` is merged into `main` when it is ready to ship.
3. Review and merge the release pull request release-please opens on `main`.

To preview the next release without touching GitHub:

```sh
npx release-please release-pr --dry-run --token "$(gh auth token)" --repo-url axelhamil/khazad --target-branch main
```

## Publishing to npm

Not wired yet (roadmap KZD-12). The CLI will be published from the release workflow with npm trusted publishing (OIDC): the workflow gets `id-token: write`, the package is linked to this repository and workflow on npmjs.com once by the owner, and no npm token is stored. Until then nothing is published.
