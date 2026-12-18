# khazad (apps/cli)

The `khazad` binary (`src/main.ts`): argv parsing, rendering, exit codes. `src/cli.container.ts` composes the modules, binds their ports and fixes the help order (`HELP_ORDER`): a command missing from it, or a listed name with no command, throws at load.

- The help text is the public contract: a change to a usage, summary or help line is a contract change.
- `--json` prints one envelope built in `render` by `successEnvelope` (`@packages/contract`): the command payload sits under `result`, `connection` and `server` only when a session was opened. Text output starts with the `db:` line only then too.
- Exit codes come from the error `kind` only (`src/exit.ts`): throw `UsageError` (2), `UnsafeTargetError` (3) or `DatabaseError` (4) from `@packages/kit/errors`, never return a code from a command; a plain `KhazadError` or any other throw is 4. An error prints its message on stderr and, with `--json`, `failureEnvelope` on stdout: never anything else on stdout. Bare `khazad` is a usage error: help on stderr, exit 2. `closeAfter` closes the session without letting a close failure mask the command error.
- `--fail-on` (global, default `none`) sees only `CommandOutput.findings`: a command that reports findings lists them there (drizzle forwards those of its measurements), else `--fail-on` never fires on it. It is parsed before any connection, and an error exit (2, 3, 4) always wins over 1.
- `--sarif` (global) prints `toSarif` of those same findings instead of the text: only the ones with a `location` become results. With `--json` it is a usage error (2). A command sets `location` only from a fact it holds (`--file` and the statement's first line), never a guessed path: drizzle has no call site, so its findings carry none.
- `src/commands/` holds the commands that sit on a package rather than a module (`install` and its alias `agents install` over `@packages/agents`); they never call `connect()`.
- `rules` reads `docs/rules/<id>.md` of the checkout (no database); an unknown id is a usage error (2).
- `src/__TESTS__/` runs the whole CLI against real containers; `commands.ts` and `run-json.ts` there are test support, not tests.
