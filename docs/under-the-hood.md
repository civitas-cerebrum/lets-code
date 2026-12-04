# Under the hood

Each launch probes the endpoints, reads `/v1/models`, runs the thinking and
vision probes, then writes pi's `models.json` and `settings.json` under the
provider id `lets-code`. Your other providers and settings are untouched.
Everything lets-code adds to pi is one extension,
`~/.pi/agent/extensions/lets-code/`, listed once as `lets-code` in pi's
startup `[Extensions]`: an `index.ts` that loads one module per feature
(`footer.ts`, `agent-guard.ts`, `git-guard.ts`, `memory-guard.ts`,
`grounding.ts`, `backend.ts`, `session-tag.ts`, `sessions.ts`, `mandate.ts`,
`subagents.ts`, `experts.ts`, `claude-code.ts`, and `sandbox/` with its npm runtime). A module is written
when its feature is on and stays inert while it is off; one that fails to
load is reported by name and the others still run. The per-feature
directories (`footer/`, `agent-guard/`, ...) and `lets-code-*.ts` files
earlier versions wrote are moved in on the next launch; only files lets-code
wrote are touched. If you have an extension of your own called `lets-code`,
lets-code uses `lets-code-ext/` instead. The banner's extension count is
lets-code's features on this launch plus your own extensions.
pi's file-search helpers (`fd`, `ripgrep`) are fetched before the first
start so the first session starts clean. Design notes and the reasoning
behind each decision are in [DESIGN.md](../DESIGN.md).

`tests/run.sh` runs the suite CI runs on every pull request: shell tests
for the command line, the probes, endpoint parsing, the chat-template effort
probe and the OpenRouter config, the move into the one extension, node tests
for that extension's index, the git guard, checkpoints, agent guard, mandate,
subagents, experts (and a lint of every built-in expert with the expert
builder's `expert-lint`), the Claude Code adapter and sandbox config.
`tests/mem-guard.test.mjs` runs the watcher and the guard against a made-up
`/proc/meminfo` and real children of at most 30 MB. `tests/mem-guard-live.sh` is a tmux-driven end-to-end run for the memory
guard.

A release is a GitHub release tagged `vX.Y.Z`: the publish workflow runs the
suite, stamps the tag into `package.json` and `LETS_CODE_VERSION` (what
`lets-code --version` prints and `lets-code update` compares) and publishes
the package to npm. A checkout says `dev`; `update --snapshot` stamps
`main-<commit>`. [CHANGELOG.md](../CHANGELOG.md) lists what changed.
