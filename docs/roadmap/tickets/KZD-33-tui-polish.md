# KZD-33 Terminal UI polish: calm motion, lighter structure

Epic E5 Reporting and CI. Size M. Phase 3.

## Why

Owner feedback on KZD-32: the human output is not pretty enough; OpenCode's animations are the reference, simple and efficient. Boxes and full width rules made the output heavy, long field labels broke the alignment, and the Tried table cut index DDLs mid identifier (`cre…blic"."events"`).

## Scope

- Progress line: an eight cell amber scanner with a fading trail (OpenCode's idea, reimplemented, zero dependency), a soft highlight passing over the step label, dimmed elapsed time, 40 ms frames, phase read from the clock.
- Reduced motion: `KHAZAD_REDUCED_MOTION` keeps the progress line with a still `⋯`, redrawn once a second.
- Lighter structure: section titles without rules, no frame around the verdict and winner blocks, one 15 column right aligned gutter for field labels and verdict badges, secondary notes dimmed, the connection URL no longer bold, verify ends on its verdict (no duplicate recap).
- Fixes: table cells cut between words (`CREATE INDEX … ON "public"."events" (...)`), long lines of a section wrapped at spaces, a word cut by a hanging wrap no longer gets a stray space.

## Out of scope

- Plain, `--json` and `--sarif` output (unchanged, goldens green).
- New content in any command.

## Acceptance criteria

- [x] `--json`, `--sarif`, piped and `NO_COLOR` output byte identical (goldens and terminal UI tests green).
- [x] Scanner moves with time, reduced motion is still and keeps the elapsed time (tests).
- [x] Field labels and verdict badges align whatever the label length; sections and boxes fit the width without rule or frame; DDL cells cut between words (tests).
- [x] `docs/assets/demo.gif` regenerated in a real pty at 120 columns on PostgreSQL 18, ending on the advise-index winner held 3 s.

## Depends on

- KZD-32 (terminal UI).

## Touches

`packages/tui`, `modules/measure/src/commands/verify.ts`, `apps/cli` tests, `README.md`, `docs/assets/`.
