# Changelog

## [0.1.1](https://github.com/axelhamil/khazad/compare/v0.1.0...v0.1.1) (2026-12-18)


### Bug Fixes

* **package:** make the npm page render the readme and describe the tool ([#44](https://github.com/axelhamil/khazad/issues/44)) ([8eff974](https://github.com/axelhamil/khazad/commit/8eff974714154f5211a19c8e44fd4ad4e1277994))

## 0.1.0 (2026-12-18)


### Features

* **agents:** claude code plugin marketplace manifest ([#13](https://github.com/axelhamil/khazad/issues/13)) ([01db8af](https://github.com/axelhamil/khazad/commit/01db8afdf9bf64db3af056cd9a3d10eaf5e3e8da))
* **agents:** load rule fiches on demand under a token budget ([#7](https://github.com/axelhamil/khazad/issues/7)) ([47a0f9f](https://github.com/axelhamil/khazad/commit/47a0f9fe2dab87e58630637618f27e0a3dfb9f41))
* **agents:** slash commands for each harness and khazad install ([#4](https://github.com/axelhamil/khazad/issues/4)) ([6abb3ea](https://github.com/axelhamil/khazad/commit/6abb3eae0dc24500d8e85e28432bb958a806e145))
* **agents:** sql-verifier, adversarial read only check of a proposed fix ([#20](https://github.com/axelhamil/khazad/issues/20)) ([a9aaea5](https://github.com/axelhamil/khazad/commit/a9aaea51c61d1c4f4b9d2f3219a164b552a78257))
* **autopilot:** resumable pipeline from top statements to the verifier's verdict ([#30](https://github.com/axelhamil/khazad/issues/30)) ([313c437](https://github.com/axelhamil/khazad/commit/313c4378c66bd5a3677562961f7fafabff57277d))
* **bench:** eval khazad on a real drizzle app and the agent end to end ([#34](https://github.com/axelhamil/khazad/issues/34)) ([f77f27f](https://github.com/axelhamil/khazad/commit/f77f27fb67ac1492178bb21a56d8119602ed152c))
* **ci:** github action that checks pull request queries against a service postgres ([#26](https://github.com/axelhamil/khazad/issues/26)) ([9f9dfdb](https://github.com/axelhamil/khazad/commit/9f9dfdb00c3b0a8f524fe8afae2757b5e88c7664))
* **cli:** khazad.config.ts and khazad init ([#5](https://github.com/axelhamil/khazad/issues/5)) ([6b8c1b0](https://github.com/axelhamil/khazad/commit/6b8c1b05eebb07a5bd95247dda2f9edd94e536ca))
* **cli:** publish khazad to npm with trusted publishing, npx and a one line installer ([#21](https://github.com/axelhamil/khazad/issues/21)) ([8bdfc20](https://github.com/axelhamil/khazad/commit/8bdfc2007e8d16ad9ff8ea7eff80cdcfdd358b51))
* **docs:** static docs site with one page per rule id, built in ci for github pages ([#18](https://github.com/axelhamil/khazad/issues/18)) ([a76fa08](https://github.com/axelhamil/khazad/commit/a76fa08fc4bba51e22c8e5d6e684af40a3d7099a))
* **drizzle:** call sites in findings and sarif relative to the git root ([#6](https://github.com/axelhamil/khazad/issues/6)) ([4a9949b](https://github.com/axelhamil/khazad/commit/4a9949b661e6a8b80ec9bde7f437a85a25683212))
* **drizzle:** flag n+1 whose query count grows with the data across seeded scales ([#27](https://github.com/axelhamil/khazad/issues/27)) ([cd83c75](https://github.com/axelhamil/khazad/commit/cd83c75a03bc7b7557ed7a2a1d56269a37dd98ff))
* **health:** audit --security reads the database security posture from the catalog ([#9](https://github.com/axelhamil/khazad/issues/9)) ([c7b24e2](https://github.com/axelhamil/khazad/commit/c7b24e201815ef269c8374ec423a8de64a81b775))
* **health:** schema health audit as findings with rule ids and drizzle fixes ([#11](https://github.com/axelhamil/khazad/issues/11)) ([721be32](https://github.com/axelhamil/khazad/commit/721be32e6d96352186bb63b5a6b2111a0e3a0b29))
* initial public release ([08b786a](https://github.com/axelhamil/khazad/commit/08b786ac53b7e122fc9456a939ca234969be6c78))
* **mcp:** read-only stdio server over the khazad tools ([#15](https://github.com/axelhamil/khazad/issues/15)) ([0661e9c](https://github.com/axelhamil/khazad/commit/0661e9ce02a0aacf7f59ff80062b51f5a7316425))
* **measure:** buffers and rows node gate, join filter and hash aggregate spill rules ([#14](https://github.com/axelhamil/khazad/issues/14)) ([4ac5171](https://github.com/axelhamil/khazad/commit/4ac517161b43318651f66ae899b5ed72f8c5ffa2))
* **measure:** khazad verify, deterministic checks on a proposed fix ([#10](https://github.com/axelhamil/khazad/issues/10)) ([7f3c8c7](https://github.com/axelhamil/khazad/commit/7f3c8c7b27c2dfce1a9c5249de7f5e6ec88c2856))
* **migration-lint:** flag security regressions in drizzle-kit migrations ([#28](https://github.com/axelhamil/khazad/issues/28)) ([0f37193](https://github.com/axelhamil/khazad/commit/0f37193146d9dbb86bfeefb26ece9085c90d9bc5))
* **migration-lint:** khazad migrations lint with a traced lock table ([#17](https://github.com/axelhamil/khazad/issues/17)) ([6c8daf8](https://github.com/axelhamil/khazad/commit/6c8daf88721a2a796d1ba8a454c12b02d9e99200))
* **prisma:** measure the sql a prisma client sends and render @[@index](https://github.com/index) fixes ([#23](https://github.com/axelhamil/khazad/issues/23)) ([722d3ee](https://github.com/axelhamil/khazad/commit/722d3ee73f7a61a4efd8d1f3749ede736c1de479))
* **report:** render a saved run as a markdown report or a pull request comment ([#2](https://github.com/axelhamil/khazad/issues/2)) ([35127bf](https://github.com/axelhamil/khazad/commit/35127bf1a41fe4469785a96027239fc0bc323105))
* **rules:** one fiche per rule id, khazad rules and check:rules ([#3](https://github.com/axelhamil/khazad/issues/3)) ([4bbc141](https://github.com/axelhamil/khazad/commit/4bbc141f4fff78ffb36b874f8af5f9d20cbafec0))
* **security:** drizzle footguns, lost filters, unbounded writes and mass assignment ([#25](https://github.com/axelhamil/khazad/issues/25)) ([f40f083](https://github.com/axelhamil/khazad/commit/f40f0838663899ecfb6412503c833baaeae83cda))
* **security:** drizzle injection routes in the code and drizzle-orm cves, located ([#22](https://github.com/axelhamil/khazad/issues/22)) ([d28dcf6](https://github.com/axelhamil/khazad/commit/d28dcf6edd9e0f104aaa2f32caaba514822e2f49))
* **security:** one khazad security run for code, migrations and catalog ([#31](https://github.com/axelhamil/khazad/issues/31)) ([f028a27](https://github.com/axelhamil/khazad/commit/f028a27c4aa07a488a71d9b5dcc1ddc87f740765))
* **security:** tenant predicate and rls checks, in the code and the catalog ([#24](https://github.com/axelhamil/khazad/issues/24)) ([f584580](https://github.com/axelhamil/khazad/commit/f58458013f45e24c1cbd7168b04cdfd8ce4dffb2))
* **seed:** realistic seed generated from pg_stats ([#16](https://github.com/axelhamil/khazad/issues/16)) ([30c5973](https://github.com/axelhamil/khazad/commit/30c59734eb1fd3b3e2535f28f975ed9ce8705647))
* **state:** .khazad/ baseline and run ledger with stable fingerprints ([#8](https://github.com/axelhamil/khazad/issues/8)) ([0df14c2](https://github.com/axelhamil/khazad/commit/0df14c2faa2936609ca3c142f3375b81eb6b8edf))
* **state:** khazad diff and baseline-aware --fail-on new ([#19](https://github.com/axelhamil/khazad/issues/19)) ([8f6c9b3](https://github.com/axelhamil/khazad/commit/8f6c9b392964e834601d71f74e2ee61efdbcb4b6))
* **tui:** calm terminal output with an amber scanner and lighter layout ([#29](https://github.com/axelhamil/khazad/issues/29)) ([70ab796](https://github.com/axelhamil/khazad/commit/70ab7965a9f1d625ad500d6a284fb4ad56a56978))
* **tui:** colored terminal output with live progress and verdict badges ([#12](https://github.com/axelhamil/khazad/issues/12)) ([3e939ba](https://github.com/axelhamil/khazad/commit/3e939ba8367b0a070cf328491052aad9b7a6bd89))


### Bug Fixes

* **autopilot:** skip khazad's own statements, advise on cold params too ([#41](https://github.com/axelhamil/khazad/issues/41)) ([77803db](https://github.com/axelhamil/khazad/commit/77803dbf3a53674b10c815bbad5be1fb335f9560))
* **catalog:** duplicate_index on unique indexes, partitioned stats snapshot, bench role cleanup ([#38](https://github.com/axelhamil/khazad/issues/38)) ([15a1b0b](https://github.com/axelhamil/khazad/commit/15a1b0b4b0cf392f843bfa0975dac08207762699))
* **cli:** final review fixes (prompt, help, prisma, security wrap, shared kit helpers) ([#39](https://github.com/axelhamil/khazad/issues/39)) ([f90f8d8](https://github.com/axelhamil/khazad/commit/f90f8d8d4cbcea465e1fc429c39c17d0a95c0f92))
* **measure:** derive limit and hidden literals of normalized statements ([#36](https://github.com/axelhamil/khazad/issues/36)) ([c120a81](https://github.com/axelhamil/khazad/commit/c120a8175dc3c09ea0ccac5a03ca39be94262ff8))
* **security:** no tenant alarm on user scoped reads, no estimate_off on limit-cut scans ([#37](https://github.com/axelhamil/khazad/issues/37)) ([2e40b1e](https://github.com/axelhamil/khazad/commit/2e40b1e258c3848b2136de8d99dd45c07b57d9d0))
* **security:** tenant scoping only as a top level and, rls drift on opening policies ([#40](https://github.com/axelhamil/khazad/issues/40)) ([6877906](https://github.com/axelhamil/khazad/commit/6877906502d301151e054e6eff9fda05705c3892))


### Documentation

* public readme and hero ([0f8db41](https://github.com/axelhamil/khazad/commit/0f8db41dd52e7e832be0fe9e020b90e405df1763))
* **readme:** hero, badges and sections like the other public repos ([0f8db41](https://github.com/axelhamil/khazad/commit/0f8db41dd52e7e832be0fe9e020b90e405df1763))
* **readme:** hero, badges and sections like the other public repos ([c85b777](https://github.com/axelhamil/khazad/commit/c85b7774e66576ad7e3606009b577473fdb6c536))
* **readme:** readable advise-index demo in place of the stale text block ([#32](https://github.com/axelhamil/khazad/issues/32)) ([9472343](https://github.com/axelhamil/khazad/commit/9472343eab0e83934a841b8e162a8c6047503bc0))
* **readme:** three scene demo tour and a readme organized by job ([#35](https://github.com/axelhamil/khazad/issues/35)) ([147ef9b](https://github.com/axelhamil/khazad/commit/147ef9b47e372e375036506c6de40d88900c240b))
* **roadmap:** terminal ui ticket ([40c13b9](https://github.com/axelhamil/khazad/commit/40c13b92beca005eacfe35a07c539deb8224497e))
* **site:** demo videos a reader can pause and seek ([#43](https://github.com/axelhamil/khazad/issues/43)) ([a22cd5f](https://github.com/axelhamil/khazad/commit/a22cd5f5d13c0d85790c71a15659aad645691559))
