# KZD-32 Terminal UI: a modern, animated human output

Epic E5 Reporting and CI. Size L. Phase 2.

## Why

Owner request after open sourcing: the human output is plain text. A first-time user judges the tool in the first 10 seconds of a run; measurements take seconds and show nothing while they run.

## Scope

- `packages/tui`, zero runtime dependency (hand-written ANSI): theme (one palette, the README's slate and amber), styled text, boxes, aligned tables, a spinner and a step progress (cold run, warm runs, hypothetical pass, each candidate), verdict badges (KEEP green, REJECT red, keep (time only) amber), buffer deltas as colored bars.
- Every human renderer of `apps/cli` and the modules goes through it: headers, findings grouped by severity, before/after table, advisor candidates, the investigate dossier, `--help` with colored sections.
- Live progress on stderr while measuring, cleared when the result prints; results on stdout.
- Capability detection in one place: animation and color only when stdout/stderr is a TTY, not CI, `NO_COLOR` unset, `TERM` not `dumb`; `FORCE_COLOR` honoured; width from the terminal, wrapping safe at 80 columns.

## Out of scope

- Interactive prompts or a full screen TUI.
- Changing `--json`, `--sarif` or exit codes.

## Acceptance criteria

- [x] `--json` and `--sarif` output byte-identical to before (snapshot tests); piped or `NO_COLOR` human output has no ANSI escape (test).
- [x] TTY output rendered in tests through a fake TTY: colors, badges and tables asserted on a stripped and a raw snapshot.
- [x] Spinner and progress never write to stdout and leave no residue on a failure (test with a failing setup).
- [x] Visual proof: recordings (asciinema cast or GIF from a VHS tape) of `explain`, `compare` and `advise-index`, the GIF embedded in the README.
- [x] Full chain green; the agent prompt still parses `--json` only.

## Depends on

- KZD-09 (report rendering).

## Touches

`packages/tui` (new), `apps/cli`, every `modules/*/src/commands`, `README.md`, `docs/assets/`.

## Risks and notes

- Determinism: the agent and CI read `--json`; human output may change freely, but tests must pin it.
- Windows terminals: basic ANSI only, no exotic glyphs beyond box drawing and braille spinner frames, ASCII fallback when the locale is not UTF-8.
- Execution: write an implementation plan first; load the `frontend-design` skill for the visual direction.
