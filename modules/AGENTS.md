# Module rules

- Entry point `src/<name>.module.ts`: `create<Name>Commands(deps: <Name>Deps): Command<Session>[]`, commands in help order; a module without port takes no argument.
- Layout, the same in every module (khazad is a stateless CLI: no aggregate, no DDD layer beyond these):
  - `commands/`: CLI adapters (options, rendering), file names without suffix (`audit.ts`, `audit-report.ts`);
  - `services/`: orchestration a command or a root adapter calls, one `<noun>.ts` per concern (`index-advice.ts`, `comparison.ts`), never a `.use-case.ts`;
  - `domain/`: pure rules and thresholds;
  - `infrastructure/`: SQL and `Tx` work (a reader shared with another module goes to `@packages/pg/catalog`);
  - `application/ports/`: the ports the module needs;
  - root `src/<adapter>.ts`: what another module consumes through its own port (`query-measurer.ts`, `index-measurer.ts`).
- Another module's capability goes through a port: the module declares its own copy of the interface in `src/application/ports/<noun>.port.ts`, `apps/cli/src/cli.container.ts` binds it. Never import another module, an app or `bench`; `@packages/*` only.
- `domain/` is pure: imports nothing outside its own `domain/`, `@packages/kit` and `@packages/contract/rule-ids` (no runtime built-in, no Zod either), holds no `Session` or `Tx`.
- `commands/` is the top layer with the module file and the root adapters: `services/`, `infrastructure/`, `domain/` and `application/` never import it; what a command and a service share lives in the service.
- `package.json` `exports` list only the files another workspace imports (by `apps/cli` or its tests), no barrel `index.ts`; each exported symbol has a JSDoc (`check:kit-jsdoc`). `apps/cli` reaches a module only through its module file, its ports and these `exports`.
- Human text goes through `context.ui` (sections, tables, fields, verdicts, findings), never a hand-built `## ` or padded table; a file the command writes (`--out`) uses `plainUi`. Long work reports its steps on `context.progress` (`within` for a phase), which measure carries in `MeasureInput.progress`.
- Tests in `src/__TESTS__/`. The whole CLI suite lives in `apps/cli/src/__TESTS__/` and guards every module; a module's unit tests stay in the module.
- Errors are `@packages/kit/errors` classes, their kind is the exit code: bad input (argument, option, SQL, snippet shape) `UsageError`, target refused `UnsafeTargetError`, server or connection failure `DatabaseError`, anything else a plain `KhazadError` (runtime).
