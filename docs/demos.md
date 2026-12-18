# Demos

Real recordings in a terminal, each a problem, the khazad run, then the fix. Pause, seek or go fullscreen; the commands and outputs are those of the run, at reading pace.

## Tour

Three scenes: a Drizzle N+1 found by running the code at two data scales, the security findings of code that passed review, and `advise-index` building each candidate index for real.

<video src="assets/demo.mp4" poster="assets/demo.png" controls preload="metadata" width="100%"></video>

## Autopilot in the terminal

`khazad autopilot` on a seeded table with a workload in `pg_stat_statements`: the pipeline stops at `awaiting analysis`, a proposal is written, `--resume` verifies it, a verdict is written, `--resume` writes the report.

<video src="assets/autopilot-cli.mp4" poster="assets/autopilot-cli.png" controls preload="metadata" width="100%"></video>
