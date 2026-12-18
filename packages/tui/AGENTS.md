# @packages/tui

Human terminal output: `Ui` (how text is drawn), `Progress` (live steps on stderr), `detectTerminal` (the one capability decision). Hand-written ANSI, no dependency, imports nothing from the repo.

- `plainUi` is the historical text byte for byte: pipes, files, CI and agents read it. The goldens in `apps/cli/src/__TESTS__/golden/` were written before this package existed and pin it; a plain change is a contract change.
- A styled call keeps every word of its plain twin once stripped (`stripAnsi`); only `deltaBars` and `recap` add lines, and only when styled. A renderer never branches on `ui.styled` to change content.
- Colors and animation are decided in `detectTerminal` only (TTY, `CI`, `NO_COLOR`, `TERM=dumb`, `FORCE_COLOR`, `KHAZAD_REDUCED_MOTION`, locale, width up to 120): never read `process.env` or `isTTY` elsewhere.
- `Progress` writes to the stream it is given (stderr), nothing before the first step, and `stop` erases its line and shows the cursor: callers stop it in a `finally`, before printing anything.
- Unicode glyphs (blocks, squares, bullets) have an ASCII fallback in `theme.ts`; widths are measured without escape sequences (`visibleWidth`), and every styled layout fits `terminal.width` (cut with a middle ellipsis between words, wrapped at spaces, or a table stacked per row).
- Calm layout on purpose: no rule under a section title, no frame around a box, one 15 column right aligned gutter for field labels and verdict badges. Motion is only the progress scanner and label shimmer, its phase read from the clock; `terminal.motion` false (`KHAZAD_REDUCED_MOTION`) stills both.
