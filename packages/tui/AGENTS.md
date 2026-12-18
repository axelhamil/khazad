# @packages/tui

Human terminal output: `Ui` (how text is drawn), `Progress` (live steps on stderr), `detectTerminal` (the one capability decision). Hand-written ANSI, no dependency, imports nothing from the repo.

- `plainUi` is the historical text byte for byte: pipes, files, CI and agents read it. The goldens in `apps/cli/src/__TESTS__/golden/` were written before this package existed and pin it; a plain change is a contract change.
- A styled call keeps every word of its plain twin once stripped (`stripAnsi`); only `deltaBars` and `recap` add lines, and only when styled. A renderer never branches on `ui.styled` to change content.
- Colors and animation are decided in `detectTerminal` only (TTY, `CI`, `NO_COLOR`, `TERM=dumb`, `FORCE_COLOR`, locale, width up to 120): never read `process.env` or `isTTY` elsewhere.
- `Progress` writes to the stream it is given (stderr), nothing before the first step, and `stop` erases its line and shows the cursor: callers stop it in a `finally`, before printing anything.
- Unicode glyphs (box drawing, blocks, braille) have an ASCII fallback in `theme.ts`; widths are measured without escape sequences (`visibleWidth`), and every styled layout fits `terminal.width` (cut with a middle ellipsis, wrapped at spaces, or a table stacked per row).
