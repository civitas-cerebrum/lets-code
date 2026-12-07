# Design

lets-code onboards a user, probes a self-hosted LLM endpoint, registers the
model with the pi coding agent so the server window can never overflow, and
starts pi with guards against the mistakes a small model makes. It is one
bash script; pi is the only harness today, `--harness` exists for others.

## Invariants

1. **Fixed provider id.** lets-code owns exactly two slices of pi's state,
   `providers["lets-code"]` in `models.json` and the `lets-code/<model>`
   entries in `settings.json`. Both are re-upserted on every launch; every
   other key is preserved. Writes are tmp+rename; a corrupt file fails loudly.
2. **The token never lands in pi's files.** `apiKey` is the literal
   `$LETS_CODE_TOKEN`, which pi resolves from the environment at runtime;
   the token itself lives only in lets-code's mode-600 config.
3. **Overflow is impossible by construction.** `contextWindow` is the full
   discovered length and `compaction.modelOverrides[…].reserveTokens` is the
   output cap, so pi compacts before `input + max_tokens` can exceed the
   window. pi's thinking budget never exceeds `maxTokens`, and vLLM's hard
   `thinking_token_budget` bounds the thinking section engine-side.
4. **No default hijacking.** `exec pi --provider lets-code --model <id>`;
   pi's global default provider and model are not written.
5. **Permissive probe, strict launch.** Every fallback endpoint is probed
   with TLS verification off, so a LAN entry with a private cert is not
   skipped; the winning https endpoint is then checked strictly.
6. **A runaway command cannot take the machine down**, and **a wrong git
   command cannot destroy work.** See the guards below.

## What is written to pi

| Input | Resolved from | Written |
|---|---|---|
| endpoint | `--url` > `ENDPOINTS`, first reachable | `baseUrl`: `<base>/v1` for OpenAI dialects, bare for others |
| model | `--model` > `MODEL` > `/v1/models` | `models[0].id`, the settings key |
| context | `--context` > `CONTEXT` > `/v1/models` (vLLM `max_model_len`, gateway `context_length`, llama.cpp `meta.n_ctx`) > 128000; a pin above the served window is warned about | `contextWindow` |
| output cap | `--output-cap` > `OUTPUT_CAP` > 32768 | `maxTokens`, `reserveTokens` |
| api | `--api` > `API` > `openai-completions` | `api` |
| thinking | `REASONING` pin > probe: one `chat/completions` with `enable_thinking: true`; reasoning tokens, a reasoning stream or think markers mean yes | `reasoning: true`, `compat.thinkingFormat: chat-template` with `enable_thinking` and `thinking_budget` template variables, `compat.supportsThinkingTokenBudget`; `modelThinkingLevels[lets-code/<model>]` = startup level |
| template effort | vLLM `/tokenize` renders the prompt with and without each candidate `reasoning_effort` value; a template that reacts gets the mapping (`TEMPLATE_EFFORT=off` skips) | `compat.chatTemplateKwargs.reasoning_effort` as a `thinking.level` template variable, `thinkingLevelMap` from pi's levels to the accepted values |
| vision | `--vision`/`--no-vision` > `VISION` pin > probe: one `chat/completions` with a 64×64 red PNG and "what color is this?"; "red" means yes, an image/multimodal error or "I cannot see images" means no, else inconclusive (setup asks, launch assumes no) | `input: ["text","image"]` or `["text"]` |
| telemetry | pi's own `enableInstallTelemetry` | `false` when the key is absent; an explicit value is kept |

`compat: {supportsDeveloperRole: false, supportsReasoningEffort: false}` is
always written (needed by vLLM and SGLang, harmless elsewhere).
`PI_SKIP_VERSION_CHECK=1` is exported so air-gapped networks do not wait on
pi's update check. `fd` and `ripgrep` are fetched before the first launch
through pi's own downloader (`dist/utils/tools-manager.js`) so the TUI does
not print download notices; the step is skipped under `PI_OFFLINE` and
never fatal.

The suggested thinking level at setup is the largest of pi's published
budgets (1k, 2k, 8k, 16k) that fits a quarter of the context window and
half of the output cap.

## Memory guard

A pi extension in the session's first pi (subagents' pis are its
descendants). Two parts.

**RAM watcher**, on by default. Once a second it reads MemTotal and
MemAvailable (one small file). At 85 % used it shows a UI notice suggesting
`/memguard on` and posts a short note to the agent's inbox; then not again
until use drops below 75 %. It kills nothing.

**Guard**, off by default (`MEM_GUARD=true`, `--mem-guard`, `/memguard on`).
It acts only on processes this session started: descendants of pi, or
members of the `lets-code-<pid>.scope` systemd user scope the launcher
creates. Never pi, its node, Claude Code or tmux. Two rules:

- **Size, under pressure.** While more than 80 % of RAM is used, any such
  process over 40 % of RAM is SIGKILLed. Below 80 % the process table is
  not even read. A process growing at hundreds of MB a second has no time
  for SIGINT. RSS comes from `/proc/*/stat` (argv only for the session's own
  processes) because a cgroup cap does not work on the Pi: the user's
  systemd delegates only `cpu` and `pids`, and a `MemoryMax` on a user scope
  is silently ignored.
- **Abandoned.** Each pi sets `LETS_CODE_PI_MARK=<pid>:<start time>` in its own
  environment, so everything it starts inherits it; the first pi also sets
  `LETS_CODE_RUN` (its own marker). Every 10 s the guard reads the
  environment of processes outside its own tree; one with this run's
  `LETS_CODE_RUN` whose `LETS_CODE_PI_MARK` names a pi no longer running (pid
  gone, or reused with another start time) gets SIGTERM, then SIGKILL on the
  next pass. Other users' environments are unreadable, so they never match.
  A process left by a pi that still runs (a dev server the agent started in
  the background) is not touched: lets-code cannot tell it from one meant
  to keep running. The Claude proxy, meant to outlive sessions, is started
  without the markers. A nested `lets-code` drops them, so it is its own run.

The guard used to be always on, with free-RAM levels (warn at 20 % free,
block non-cleanup bash at 10 %, stop the largest process at 5 %, kill it at
2.5 %) and, since #98, size limits checked whatever the free RAM (20 % of
RAM per process, 45 % per session). Those were too strict for ordinary work.
The free-RAM levels are folded into the watcher's 85 % warning and the
guard's 80 % line; the per-process and session limits are gone.

A bare "Killed, exit 137" cost the agent ten minutes of re-running the same
test, so a kill is told. The notice goes into the inbox of the session
that owns the process (its nearest ancestor with a registry entry, so a
subagent's process goes to the subagent), through the same files the
`message` tool writes. It is marked `from.kind = "guard"`: it never starts
a turn and steers a busy session, so the agent reads it right after the
command that died, not after the turn. It says the command, pid, size and
why, and to bound the input instead of running it again. The same command
for the same session is told once per 5 minutes and killed every time;
abandoned processes are told the same way, once per 5 minutes. Kills,
watcher notices and toggles are JSON lines in
`<agent dir>/lets-code-memory-guard.log` (moved to `.1` past 1 MB). Without
sessions the notice comes with the next tool result.

An earlier cap-based design (`MemoryMax`, `ulimit -d`) limited sessions
even when the machine had RAM to spare, and taught three things: the
default `OOMPolicy=stop` kills the whole scope after one OOM kill (so the
scope sets `continue`); swap at a cap livelocks instead of triggering the
OOM killer; a scope must not be created inside an already limited cgroup,
because it would escape that limit. The guard defers to a machine-wide
memguard daemon when `/run/memguard` exists; the watcher still runs.

## Disposable thinking

pi sends every earlier turn's thinking back to the model with each request.
Measured on a 262k window at thinking `high`: a subagent that read 13k
tokens of source reached 80 % of the window and compacted, 77k of it its
own thinking; a turn that produced 16.5k tokens (13k thinking) grew the
next request by 17.2k.

On by default. `/disposable-thinking off` in a session turns it off there
and remembers it for later launches (lets-code-state.json, key
`disposableThinking`); `/disposable-thinking on` the same way, and
`/disposable-thinking` alone says which it is and how much the last request
left out. `DISPOSABLE_THINKING=true|false` in the config,
`LETS_CODE_DISPOSABLE_THINKING`, `--disposable-thinking` and
`--no-disposable-thinking` decide a launch when given.

- **What is dropped:** in the `context` event, the thinking blocks of every
  assistant message but the latest (`LETS_CODE_THINKING_REPLAY=<n>` keeps
  the latest n, and `all` turns the feature off for the launch, which is
  what an unset window meant when it belonged to the agent guard). The latest keeps its thinking
  because its tool result is what the model reads next.
- **What is not changed:** the session file, what pi shows, and every
  message that is not an assistant's. Each message is dropped from once, when
  it stops being the latest, so the unchanged prefix of the prompt stays the
  same from request to request and the server's prompt cache still holds.
- **Children:** the switch is an environment variable, so a subagent or
  another extension's agent started from the session follows it, including
  after `/disposable-thinking on|off`. A subagent's own choice is not
  remembered.
- It is a module of its own (`disposable-thinking.ts`), written at every
  launch, so it works with the agent guard off.

## Git guard

Off by default. `/git-guard on` in a session turns it on there (the launch's
`pi/*` branch switch, done then) and remembers it for later launches
(lets-code-state.json, key `gitGuard`); `/git-guard off` the same way.
`GIT_GUARD=true|false`, `--git-guard` and `--no-git-guard` decide a launch
when given.

- **Launch:** a repo whose HEAD is not on a `pi/*` branch gets
  `git switch -c pi/<timestamp>`. A merge, rebase or cherry-pick in progress
  is never switched away from.
- **Hook:** before each edit, write and bash call, `.git/HEAD` is read. Off
  a `pi/*` branch, edits are blocked and only git inspection, `--continue`
  and `--abort`, and a switch to a `pi/*` branch pass. On every branch the
  irreversible commands are refused. The bash call is lexed like a shell:
  quotes, brace expansion, operators, subshells, heredocs (data, unless fed
  to a shell), `sh -c`, `eval`, `env`/`sudo`/`xargs` prefixes, `cd`,
  `git -C`, variables assigned in the same call. A path the lexer cannot
  resolve is refused when it would be written or removed. Aliases and
  unique-prefix abbreviations are resolved first. Calls over 500 simple
  commands are refused rather than judged in part.
- **Checkpoints:** the working tree is committed through a private index
  (`.git/lets-code-checkpoint.index`) under
  `refs/pi-checkpoints/<branch>/<stamp>` before each tool call and,
  debounced, after it. Identical trees are not stored twice; 200 per branch
  are kept; untracked files over 20 MB and untracked sets over 500 MB are
  left out; a repo whose snapshot takes over 2 s is snapshotted in the
  background only. Failures go to `.git/lets-code-checkpoint.log`, never to
  the model.
- **Not covered:** indirection the lexer cannot see, such as a variable
  holding a command or a script on disk. The checkpoints are the backstop.

The guard adds nothing to the prompt or to tool results; a blocked call
gets a reason under 200 characters that names a reversible alternative.

## Agent guard

A pi extension for failure modes measured in a 48-session benchmark (6
tasks, 4 thinking levels, 2 runs each) against a local thinking model: a
bash call that never returns blocked sessions for 19 and 38 minutes; a
thinking section cut at its budget continued as plain-text reasoning until
the output cap and the session ended with nothing done; sessions that had
passed every hidden test refactored for 20+ minutes and one broke a working
solution; a refactor went 4 edits without a test run; the model's thinking
hand-evaluated Python in 58 % of hard-task blocks and blamed its own test
expectations six times as often as its code. Each rule answers one of
these: default bash timeout, continuation of a cut-off reply, wrap-up hint,
test reminder, and required executed verification. The dynamic thinking
levels (auto, adaptive: off or medium, raised on a struggle signal) were
removed in 2026-12: tuned on that benchmark, opt-in, and their main lever
(thinking off) is ignored by the models used since.

For the test reminder and the verification check, an edit counts as a
source change unless the file is documentation or text (`NONCODE_RE`:
md, markdown, rst, txt, org, adoc, tex, csv). Config files (json, yaml,
toml, xml, ini, env, lock files) still count: a `package.json`, a CI
workflow or a `tsconfig.json` can break a build.

Nothing in the guard ends work on its own (#75). The one literal kill is the
default bash timeout: pi stops the process tree and errors the call, and
pi's bash tool tells the model there is no default, so a long build or test
suite died at 300 s and the model never knew to pass a longer `timeout`.
The prompt section now names the default, a call stopped by it gets a
one-line hint to rerun with a larger timeout, and `LETS_CODE_BASH_TIMEOUT=0`
turns it off. The wrap-up note is advice ("finish with a short summary if
every requirement is covered by a test you ran; otherwise test what is
missing"), never "make no further tool calls", and `LETS_CODE_WRAP_TURNS=0`
turns it off. The firm stop that followed an ignored note fired on time
alone, without re-checking that the tests still passed and with test-file
edits not counting as work; it is opt-in (`LETS_CODE_FIRM_STOP=1`) and then
needs the tests passing and no edit of any kind since the note.

A hard thinking budget was once a fixed `samplingParams` value (half the
output cap) for every level; Qwen3's template ignores the soft hint, so
low, medium and high were the same configuration. pi's per-level budget is
sent instead, via `compat.supportsThinkingTokenBudget`.

## Optional features

The mandate, the sandbox and the MCP import are off unless `lets-code setup
full` / `granular` or the config turns them on; subagents, the experts and
the Claude Code adapter (where a project's `.claude` needs it) are on by
default. Each is a module of the lets-code pi extension written like the
guards, inert without its `LETS_CODE_*_ON` variable.

**One extension.** pi lists every extension it loads by path, so one
directory per feature showed six to ten names. All modules now live in
`~/.pi/agent/extensions/lets-code/` behind one `index.ts`: pi loads only a
directory's `index.ts` (or what its `package.json` `pi.extensions` names; it
does not recurse), so a module never loads on its own as well (checked in
pi 0.87.1 and 1.0.3). The index imports each present module in pi's former
order (alphabetical), awaits its factory (pi allows async ones) and catches
per module: an import or setup error becomes one `ui.notify(..., "error")`
at `session_start` (stderr without a UI) naming the feature, instead of
pi's `[Extension issues]` naming only `lets-code` and dropping every
feature with it. A pi package was not used: it needs a `packages` entry in
settings and still lists one name per extension it declares. Migration
runs every launch and touches only what lets-code wrote (first line
`// Written by lets-code`); the sandbox directory moves whole so its
`node_modules` is kept.

**Mandate.** A role per session (the mode) or per subagent (`LETS_CODE_ROLE`
from the agent file). Decisions are made in `tool_call`: tool allowlist,
path scopes (symlink-resolved), bash command groups over a small shell lexer
(operators, quotes, `sh -c`, `$(...)`, heredoc bodies as data, env/wrapper
prefixes, redirection targets), MCP by server name, dispatch rights for the
`subagent` tool. `ask` prompts through `ctx.ui.select` (once / session /
deny) and blocks without a UI and in a subagent (the user talks to the main
session only, so a child never puts a dialog in front of them; it does
without, or names the refusal in its report); denies are one line under 200 characters and
go to a JSONL log. The design is kernel-mandate's manifest idea made cheap
for pi: no role tags in prompts (the role travels in the environment of the
child process lets-code spawns), no multi-paragraph denials, and no second
enforcement layer; the sandbox is the binding boundary. Precedence: built-in
roles, then `~/.pi/agent/mandate.json` (may add roles, change defaults),
then `.pi/mandate.json` (tighten only: intersect lists, move allow → ask →
deny, never bypass; read once the project is trusted). A broken manifest
fails closed to the built-in roles. Mode changes are announced on
`pi.events` (`lets-code:mode`) for the sandbox.

**Who approves a run.** The agreed design had the user approve the
criteria, the plan and the result. In use the orchestrator then sent the
user to `/factory resume` (it could not resume a run itself), and the
plan's dialog popped up in the middle of the user's conversation. Now a
run the orchestrator starts through the expert pauses at every checkpoint
and returns it as the tool result: the criteria, the full plan, the
findings of a stuck round, or the result, with the call that goes on
(`resume`, `decision`, `text` for an edit). The orchestrator decides and
asks the user only for a significant design decision; the criteria it
wrote into the ticket are confirmed for it. A run the user starts with
`/factory` keeps the dialogs. A stop records its checkpoint (`stoppedAt`,
or the note of an older ledger), and a resume asks that checkpoint again:
before, `/factory resume` of a stopped run returned at once. The
orchestrator role excludes the `worker` subagent (`"!worker"` in its
dispatch list; a project manifest cannot drop the exclusion): in a live
check it handed a small task to `worker`, which wrote the code into the
user's folder with no review; code now goes through the factory.

**The bricked run.** The next phone run (a computer opponent for a terminal
chess game) used all five fix rounds on one design finding: `.pyc` files
tracked in the change. The engine itself had staged them (`git add -A`
before each review), the developer cannot unstage (no git writes), and a
`.gitignore` does not unstage. The change is now staged afresh from the base
each time (`git read-tree <base>`, then `git add -A` without bytecode,
caches and `node_modules`). Running out of rounds no longer stops the run:
it stays at the stuck checkpoint with final or stop (a stop there could not
be resumed, and the orchestrator's resumes did nothing), and an older ledger
stopped that way is resumed there. A `more` decision's text reaches that
round's developer (the orchestrator had sent exact fix instructions that
were dropped).

**Orchestrator mode.** The software factory's main session plans and
dispatches; experts change the code. That is the `orchestrator` role: plan's
read-only scope (no edit or write, bash read-only, MCP denied) with
dispatch to every agent and a prompt section that says to agree the ticket
with the user, hand each part to the expert for it and fix a blocked run by
sharpening the ticket, never by patching its worktree. Running the tests is
denied too: that is the tester's and the engine's. The factory module
switches the session into it when a run starts or resumes, through a hook
the mandate leaves on `globalThis` (the two modules are loaded separately);
the mode's prompt reaches the model on its next turn, so the run's result
says it as well. It is the main session's role only: a child that would
inherit it (`LETS_CODE_MODE` travels in the environment) gets the default.
A child that inherits `ask` keeps its limits but never asks: what `ask`
would ask about is refused (not loosened to `auto`); so are the Claude Code
adapter's `ask` rules and hooks in a child.
The mandate is off by default, so where the experts are on and the mandate
is not, the launcher still writes the module with
`LETS_CODE_ORCHESTRATOR_ON=1`: it enforces nothing and registers only
`/orchestrator` until a run or that command engages the orchestrator, and
goes dormant again when the user leaves it. `--no-mandate` turns that off
as well. Read-only bash had holes that matter once nothing else may write:
`sed -i`, `find -exec`/`-delete`, `fd -x`, `awk` with `system()` or a pipe,
`sort -o`, `git ... --output`, `uniq in out`, `xxd -r`, `tree -o` now count as
writes under every deny-by-default role (plan too); `cd`, `pushd` and
`popd` count as read-only (what follows them is judged on its own).

**Asking for a mode, and the /mode menu.** The main session's model has a
`mode` tool (`{to, reason}`): the user sees the switch and the reason in a
dialog and confirms or declines; without a UI it is refused. It stays
active in every role (apply adds it to an allowlist, tool_call lets it
through), since it is the way out of plan. Its targets are the menu's
modes minus bypass roles: `yolo` stays the user's pick. A confirmed switch
from plan runs no plan (the model goes on in the same turn); pi takes the
new active tools on the next request, but the role's prompt section only on
the next turn, so the result carries the new role's prompt. A refused call
now points the model at the tool rather than at `/mode`. `/mode` without
arguments is a menu (`ui.select`) of the cycle, the default and the user's
own roles (built-in subagent roles are taken by name only), each with its
`description`; with the mandate off it is there too, listing `yolo` (no
mode: the dormant state; it was called `off` before), `auto` (the built-in
rails, taken up in the session) and the dormant modes the launch has (plan,
orchestrator). The model may ask for `auto` there, never `yolo`, so leaving
plan by the tool goes to `auto`. Subagents register
neither. `LETS_CODE_MODE_SWITCH=auto` lets the tool switch without asking
for one launch: then it needs no UI and notifies the user with the reason;
bypass roles stay out of its reach either way. (A menu line and a dialog
choice that turned this on, remembered in lets-code-state.json, came first;
asking is the default, and they went.)

**Orchestration: plans for it, deliveries reviewed.** lets-code is for
small models, whose context is the scarce thing: a plan carried out step by
step in the main session fills it. So where orchestration is there (the
experts on, and the role: the mandate, or the dormant one), plan mode's
prompt asks for a plan written for it (each step one self-contained task
for one expert, small enough for a fresh context, with who does it and how
it is reviewed), and the plan dialog's first choice is "Execute with
orchestration": the session goes into orchestration and is sent the plan to
carry out; leaving orchestration then goes where plan was entered from, not
back to plan ("Execute here" is the old path). The mode tool's ask out of
plan into orchestration carries the plan the same way; `/orchestration`
typed in plan still nests (back to plan). Without the experts nothing
changes. Orchestration never verifies a delivery itself (it cannot run
tests anyway; reading the diff to judge it is ruled out in its prompt):
a factory run comes reviewed, anything else goes to expert-reviewer (and
design-reviewer), and it acts on APPROVE or REVISE. The mode tool also tells
the model to ask for plan mode first on a medium or large task. The mode
was called `orchestrator`: `modeName` maps the old name wherever a mode is
named (LETS_CODE_MODE/ROLE, `/mode`, the mode tool, mandate.json's default,
cycle and roles, MODE and `--orchestrator` in the launcher); the command is
`/orchestration` only.

**Plan mode, always there.** `/plan` lived below the mandate's on switch, and
the mandate is off by default, so a plain launch had no plan mode. Now the
launcher writes the module with `LETS_CODE_PLAN_ON=1` whenever the mandate
is off (not with `--no-mandate`), the same dormant form as the orchestrator:
nothing is enforced and only `/plan` and `ctrl+alt+p` are registered until
the user enters plan; leaving it returns to the dormant, unrestricted state
(the mode event then carries `off: true`). The plan role's scope is
unchanged. Plan remembers the mode it was entered from and goes back there
(it used to go to `auto` always); so does the orchestrator, and the two
nest. The approval works like Claude Code's: on `agent_end` in plan mode
with a UI, if the last reply has a `Plan:` heading, one dialog per plan:
execute (leave plan, keep the plan with `appendEntry("lets-code-plan")`,
send the execute message as a follow-up), refine (the plan in the editor,
sent back as the next message), or stay; only after a reply that ended
normally (`stopReason` "stop"), not an aborted or cut-off one. The Claude
Code adapter now takes `permission_mode` from the mode event when there is
one, so hooks see a runtime `/plan` as `plan`. Plan allows `subagent` and
`expert`, so a child would have run unrestricted (dormant: its mandate
returns early; on: it got the launch mode). The mandate now leaves the live
mode on `globalThis.__letsCodeMode`, and the subagent tool starts a child
of a plan-mode parent as `readonly` (or its file's role if that writes
nothing in the project: plan, reviewer, researcher) with
`LETS_CODE_MANDATE_ON=1`; other live modes reach the child the same way.
An allowlist role now filters from the tools saved before the first one,
so orchestrator -> plan keeps `codemode`, and leaving restores those plus
any tool that became active meanwhile (late MCP or expert tools).

The first live use (Haiku on the phone, "a simple chess game, start fresh")
never reached a stage: `cd` was denied, the factory refused a folder that
was not a repo, the model asked the user to `git init` (the prompt's "a
change you designed line by line is the same thing" read as forbidding
delegated setup), and the subagent's first commit failed because git on the
phone has no identity. So a run now starts a new project itself: a folder
that does not exist or is empty is made a repo, and a repo without a commit
gets an empty first one from the empty tree (index and files untouched); a
folder with files that is not a repo is still refused. The factory's commits
add `-c user.name/user.email` ("lets-code factory") only where `git var`
finds no identity, and change no config. The prompt now says never to ask
the user to run a command, and that setup outside the run's repo goes to a
subagent first.

A replay of that session on borealis (same messages, git without an
identity) then ran end to end in 15 minutes: a new repo, 7 criteria, plan,
build, both reviews with one design fix round, the judge's ACCEPT, and a
commit by "lets-code factory"; 29 tests pass and the game mates. Getting
there found more: Haiku names brief fields its own way (acceptance_criteria,
test_command), so they are read too; it writes remarks into paths and
commands ("/x/chess (empty; becomes a repo)", "make test (the unit
tests)"), so a trailing remark is dropped from the repo path and from a
command that does not parse (`bash -n`), and one that still does not parse
stops the start instead of failing "as before" at regression; the developer
was not told its worktree is the repo the ticket names, and stopped; Claude
Code's own environment lines (the proxy's folder and machine) misled the
model about where it works; and the mandate read heredoc bodies and quoted
text with `>` as redirections (a judge's script comment "-> still" was a
write to `still`) and missed `git -C dir commit` as a git write.

**Subagents.** One `subagent` tool (single / parallel / chain), modelled on
pi's example but with a short schema (the community packages measured 6k
to 8k tokens per turn). Agent files: Markdown + YAML frontmatter in
`~/.pi/agent/agents`, `.pi/agents`, `.agents/agents`. A child is `pi --mode
rpc --session <run>.pi.jsonl --provider lets-code --model <id> [--thinking]
[--tools] --append-system-prompt <file>` sent `"Task: ..."` as its first RPC `prompt` with
`LETS_CODE_SUBAGENT_DEPTH` and `LETS_CODE_ROLE` in its environment, parsed
from `message_end` events; concurrency 2 by default (one GPU); depth 1 (a
child registers no tool, so it pays nothing for it); 50 KB output cap. A
task turn has a budget: the agent file's `timeout`, else
`LETS_CODE_SUBAGENT_TIMEOUT` (1800 s; a fix-test-fail loop keeps every bash
call short, so the agent guard's bash timeout never ends it). A cut turn's
result names the child's last three tool calls from its run record
(`runAgent` attaches them before resolving), so the orchestrator narrows the
next task to that obstacle; the method says so, and the starter worker stops
and reports a failure that survives three different fixes.

**Subagent sessions (`/subagents`).** Each child writes a real pi session
file (`--session`, created empty and 0600 first; pi writes its header into
an empty file) under `lets-code-runs/<session>/`, outside pi's session
store, so `/resume` and `-c` never list it. The footer navigator and
`/subagents <n|name>` show it in place (below: the main session stays
loaded); the commands that read or change the open session, and a pi
whose layout is not the expected one, switch the TUI into it with the
command ctx's `switchSession`, as `/resume` does, so pi itself draws it. The navigator
is the footer list (a block the footer module draws, or a widget below
the editor without it): `◂ main` and the runs. A terminal input hook
(`onTerminalInput`) gives it the keys on ↓ when pi's editor has its cursor
on its last visual line (`isOnLastVisualLine`, or `isEditorEmpty`) and
neither its history (`historyIndex`) nor its autocomplete
(`isShowingAutocomplete`) has ↓, as Claude Code moves into its tasks
footer; and on alt+s. While the list has them it takes ↑ ↓ enter x esc; ↑
above the first row, esc or any other key give them back (that key goes to
the editor). It acts only while pi's editor is the focused component, so a
selector or a dialog keeps its keys. The arrow sequences are pi-tui's key
matching, so both `ESC [ B` and the application-cursor `ESC O B` that
Termux sends count (tested with the bytes on the phone). Focused, the
selected row is drawn as pi's `SelectList` (the /model list) draws its
own: the whole line in the theme's `accent`, no background and no marker
of its own (the row keeps `◂`, `▸` and its status mark), so it follows
every theme; the keys line is in the accent too; unfocused, the names are dim and nothing is marked selectable. The list has the same height with and without the
keys (its last line is the keys line either way). The hook has no
`switchSession`, so a switch sends the command (`/subagents back`,
`/subagents id:<run>`) with `pi.sendUserMessage(..., {
expandPromptTemplates: true })`, which pi runs as a command; an `input`
hook drops the text should it ever reach the model.

Children are interactive: each is a pi in `--mode rpc` (the `Child`
driver in `subagents.ts`), started with the agent's tools, thinking level,
skills, role (`LETS_CODE_ROLE`), agent dir and instructions (kept in
`<run>.prompt.md`) and `--session` on its file. The call sends the task as
the first `prompt` and returns the last reply when `agent_settled` comes,
so the parent's tool result is what `-p` gave; the requests of the parent
and of the child were compared byte for byte with main through a fake
OpenAI server. The process then rests: in its session the user's prompt is
an RPC `prompt` with `streamingBehavior: "steer"` while it works (what
Enter does while the main session streams; pi's follow-up key cannot be
told apart, because the TUI's own session is idle) or a new turn while it
rests; Esc (a terminal input hook, active only while the child works)
sends `abort`; `!` is the RPC `bash` command, `/model` and the thinking
level `set_model` / `set_thinking_level` (from pi's `model_select` and
`thinking_level_select` events), `/compact` the RPC `compact` (the TUI's
own compaction is cancelled in `session_before_compact`; in place only
`/compact` is, as the session pi compacts on its own there is the main one). A child that
rested `LETS_CODE_SUBAGENT_IDLE_S` (300 s) gets its stdin closed (pi's
orderly exit; SIGTERM, then SIGKILL after it); so does every child when
the main session ends (`session_shutdown` other than our own switches and
`/reload`), when its run is pruned, and when pi exits. At rest a child is
`unref`'d, so `lets-code -p` does not wait for it; without a UI it is
stopped after its turn. The next prompt starts it again from `rec.spawn`
(saved in the transcript), on the same session file: same agent config,
also after a restart. Dialogs of the child's extensions arrive as
`extension_ui_request` and are shown with the TUI's `select` / `confirm` /
`input` / `editor`, prefixed with the agent's name (cancelled without a
UI); this replaces the headless answers a `-p` child had.

How live: pi reads a session file once, at the switch, and a child appends
a message only when it is complete. Following the file alone would
therefore show whole messages only, and RPC does not change that: pi
1.0.3's interactive mode draws only its own `AgentSession`'s events, and
`RpcClient` is a programmatic client, not a viewer. So the driver, which
reads the child's event stream anyway, keeps a transcript per run (the
task, assistant messages rebuilt from `message_update` deltas and replaced
at `message_end`, user messages, tool runs from `tool_execution_*`,
retries and compaction as notes; status, tokens, the parent call), and in
a child's session a widget above the editor draws what the file does not
hold yet: the message on its way, running tools and steers not yet taken,
with pi's exported `UserMessageComponent`, `AssistantMessageComponent` and
`ToolExecutionComponent` (with the built-in tools' renderers; a plain
renderer takes over if they fail). Each event the child completes is then
added to the chat in-process: `pi.sendMessage` of a custom message
(`lets-code-subagent-message`, `triggerTurn: false`, so it is appended to
the open session and pi adds it to the chat at once, as it adds a message
in the main session), drawn by a `registerMessageRenderer` renderer with
the same components (their own spacer line dropped: pi's message box puts
one), in order, up to the first event still on its way; the widget leaves
out what was added (and its first spacer: pi puts one above the widgets),
so moving a message from the widget to the chat moves nothing on screen.
The first version reopened the session (`switchSession`) after each
completed message instead; each reopen redrew the whole chat, which made
the view jump on the phone and showed pi's own footer between the reloads.
Now the session is opened only when the user switches; frames taken every
0.5 s while a child streamed showed no jump and no screen clear at 70 and
120 columns. The copy the TUI opens stops before an assistant message
whose tool calls have no results yet (pi would draw them pending and never
hear the end); the rest comes in as above. Matching what the file holds:
user and assistant messages by count, tool calls by `toolCallId`.

Commands in a child's session run in the TUI as in the main session. pi's
own commands that read the open session (`/copy`, `/export`, `/share`,
`/session`) would see the copy without the messages added since it
opened, so a key hook (`onTerminalInput`, Enter) holds them, opens a fresh
copy and submits them again (`tui.handleTerminalInput`); that is the one
reload, and it happens when the user acts. `/name` goes to the child
(`set_session_name`), `/resume` is submitted in the main session (from the
copy, pi would list the runs dir), `/new` is cancelled in
`session_before_switch` and a new main session started instead,
`/fork`/`/clone` are cancelled in `session_before_fork` with a note. A
mandate `/mode` acts on the main session: children register no mode
commands, their role is fixed.

The footer and the thinking level follow the session on screen. Each run
record carries `stats` (the child's own session): its model and thinking
level from the spawn arguments at launch; after each of its responses its
usage counted from `message_end`, then replaced by its RPC
`get_session_stats` (tokens, cost, context use) and `get_state` (model,
thinking level), asked only with a UI and at most every 2 s while it works
(once more when it settles), which an older pi without them simply leaves
out; tok/s
and time to first token from its stream (`turn_start` to the first
`*_delta`, first delta to `message_end`). While `view.viewing` names a run
(switched or in place), the footer module reads that record (from the
registry on `globalThis`) instead of the TUI's session: the copy a switch
opens is frozen and has no stream, and in place the TUI holds the main
session. A level changed there goes to the child (`cycle_thinking_level`,
`set_thinking_level`) and the answer is recorded as its level, and as the
`--thinking` of its spawn arguments, so a restart keeps it. In a switched
copy the copy is set to the child's level when it opens, so pi's keys move
on from it; the `thinking_level_select` that this fires is matched against
a queue of the levels the view set itself, not against the recorded level,
so picking A, B, A quickly passes on all three. The main session's level
is kept aside (with its file) when a copy opens and put back when that same
session opens again: pi reopens it at its default, not at the level it had; `/resume` of another session from the copy, or a switch that
does not happen, drops it. In place the TUI holds the main session: its
`thinking_level_select` events are its own and are neither passed on nor undone; there Shift+Tab and
`/thinking <level>` are taken by the key hook and sent to the child. A level picked
in a session is never saved as a default (lets-code adopts only a default
the user sets in pi, see `lc_thinking_default`), so a child's level cannot
become the main session's. `/subagents` alone always opens the navigator:
its argument completions appear only once a letter is typed (pi 0.87 takes
Enter for a highlighted completion, which turned `/subagents ` into a
subcommand).

pi's keys: pi applies its toggles to the chat's components (Ctrl+O calls
`setExpanded` on every expandable message, which pi's custom message
boxes pass to the renderer; Ctrl+T calls `setHideThinkingBlock` only on its
`AssistantMessageComponent`s), so the child's added messages and the live
part read the state themselves: tool output from `ui.getToolsExpanded()`
and pi's per-message expanded flag, hidden thinking from pi's setting
(`pi.getSettings()` on pi 1.0, `settings.json` on 0.87, and the toggle
key itself so the change shows at once). Expansion (Ctrl+O) applies to
completed tools only: a running tool keeps its live tail preview, so its
output cannot outgrow the live widget, which is not scrollable. Keys
whose effect is the child's go to the child: Esc (`abort`), the follow-up
key (the next prompt is sent as `followUp`), the dequeue key
(`clear_queue`, back into the editor), copy (the view catches up first).
The bindings are read from `<agent dir>/keybindings.json` over pi's
defaults.

One writer: the child process owns its session file, and pi appends to
whatever session it has open (a model or thinking change, a `!` record),
so the TUI opens a copy, `<run>.view.jsonl`, made when the session is
opened; what pi appends to the copy stays there. The agent guard still
skips its thinking-level reset and the Claude Code adapter its
SessionStart/SessionEnd hooks for such a switch. When a turn the user
started in a child ends, its reply goes to the main session as a custom
message (one line of where it comes from, then the reply) with
`triggerTurn: false`, held while a switched copy is open: the model there
is informed without a turn of its own.

Detaching: `switchSession` tears the current session down first, which
aborts the turn in flight, and with it a `subagent`, `expert` or
`workflow` call and its children. The switch sets `reg.switching`; a call
wrapped in `detachable()` treats an abort that comes while it is set as a
detach: its work keeps its own signal, the tool returns a short note at
once (that note is the only text this feature ever puts in context, and
only when the user switches mid-call), and when the runs end their report
is sent to the session the call came from with `pi.sendMessage(...,
{ triggerTurn: true, deliverAs: "followUp" })` (see below for a switched
copy). A plain abort (Esc) still stops the children.
`detachable(..., after)` also detaches once `after` ms have passed
(`backgroundAfter`: the call's `wait` or `LETS_CODE_SUBAGENT_WAIT`, default
0), in the interactive main session only (`isTui`, depth 0): there a call
never holds the session up, and from then on the call's abort is ignored
(the main session's Esc stops its own turn, not the runs; a run stops with
its own stop: `/subagents stop`, `subagent({action: "stop"})`). The note it
returns (`backgroundNote`) names each run's id and pid and the ways to
reach it. A workflow's agents start as its script goes, so its note names
the workflow (`BgCall.name`) and whatever runs have started; its runs carry
the call id (`RunMeta` tool "workflow"), so status tags them with the
workflow, lists a workflow between agents, and `stop` takes the workflow's
name. `subagent({action: "status"})` lists the running runs with time,
turns, the last assistant text and `lastSteps`. Print and RPC mode, and
calls at depth > 0, wait as before: there nothing would take a later
report, and a child's turn must not end with its own children running.

Switching while the main session works: the teardown above aborts the
turn in flight (the model's reply, a running tool, queued messages, and
pi prints `This operation was aborted`), and pi 0.87 and 1.0 have no
switch that keeps the old session running. So no `switchSession` is made
while the main session works (`agent_start` .. `agent_settled`,
`ctx.isIdle()`, `ctx.hasPendingMessages()`): the child is shown in place.
pi's interactive layout is the same in both versions (`tui.children`:
the document of header, resources and chat, then the pending messages,
the status, the widgets above, the editor, the widgets below, the
footer); the chat container is swapped for a component that draws the
run's completed events with pi's message components (the `Transcript` of
the live widget), and the pending and status containers draw nothing
(their own `render` replaced, put back on `back`: pi 1.0's fullscreen
layout, its default, draws them through its own references, so swapping
them out of `tui.children` would leave the main session's queued
steering and status on screen). The
main session object is untouched: its turn runs on, writes its session
file and fills its own chat, which comes back on `back`. In place the key
hook keeps the main session's keys off it: Esc stops the child or is
eaten, shift+tab and ctrl+p go to the child's RPC (`cycle_thinking_level`,
`cycle_model`), `!` runs as the child's `bash` command (the `user_bash`
hook refuses it, so nothing lands in the main session), `/thinking
<level>` and `/compact` are passed on, and the commands that read or
change the open session (`IN_PLACE_DEFER`, ctrl+l, ctrl+x) are held with
a note until the main session is idle, then run in the child's real
session. Completed child messages are not added to the main session as
custom messages in place (the view draws them). In place the TUI's session
is still the main session, so its `input` hook sees the main session's
own input too: messages typed into the main session while it compacted
(pi keeps them in its compaction queue and submits them, as `interactive`
input, when compaction ends) and other extensions' `sendUserMessage`.
Routing all of that to the viewed child leaked the main session's queued
messages into the child (#73). So in place a message typed for the child
goes to it from the key hook (Enter, and the follow-up key as a
follow-up), never through pi's submit, whose compaction queue would hold
it for the main session; a slash text (a prompt template or skill) is pi's
to submit and is marked there, and the `input` hook in place takes only
that marked text; everything else is the main session's. The child's
queue as drawn follows its own pi's `queue_update` events (by text match
on `message_end` as a fallback).

The main session idle, the child is shown in place too (#133). A real
switch then would abort nothing, but `teardownCurrent` disposes the main
session's `AgentSession` and pi holds one at a time, so until the user
came back nothing could run it: a background call's report, a near-limit
note (`Pending`, see `flushPending`) and a message to the session's inbox
(the sessions module's `st.held`) all waited, and an orchestrator waiting
on a subagent stalled while the user watched that subagent. In place the
main session stays loaded, so `flushPending` sends a report at once and it
starts the turn as a follow-up, the run still on screen; the status adds
`main session working` from `agent_start` to `agent_settled`. The real
switch is left for what needs the session open in pi: the held commands
(`/subagents refresh`, the main session idle) and a pi whose layout is not
the expected one (the last resort; while the main session works that is
deferred with a note). In such a switched copy, a waiting report that
starts a turn (not a quiet continuation reply), or a message in the inbox,
calls `reg.wake`: when pi's editor has the focus (a selector or dialog
keeps it, retried every second) and the layout allows in place, it sends
`/subagents back` with `view.reopen` set to the run, and the main
session's `session_start` shows that run in place again (the module is
loaded anew on a switch, so the session that opens does it, not the
closure that asked); the report goes out from the switch's
`withSession`, which pi calls once every `session_start` handler has been
awaited, so another module's setup of the session (the model and thinking
level put back, #132) comes first; `flushPending` sends nothing while our
own switch is under way (`reg.switching`). If the switch back never comes
(5 s), `waking` and `reopen` are dropped and the report asks again. What
in place sets aside on pi's containers is kept on the registry, so a
`/reload` there (the module loaded again) puts it back and shows the run
in place again. In place, Esc with the child at rest and the main session
working is still eaten, with a note on how to stop the main session. From a
switched copy, picking another run goes the same way: back to the main
session, that run in place. The tradeoff: the in-place view is lets-code's
drawing of the run (the `Transcript` of pi's components), not pi's own
session view, and the commands that act on the open session cost a real
switch, after which a report takes the screen back to the main session.

The registry lives on `globalThis`, so the copies of `subagents.ts` that
the experts and Claude Code modules import share it, and a switch or
`/reload` (which load the module again) keep it. The footer list
(`/subagents toggle`, saved as `subagentsFooter` in lets-code-state.json)
is a block the footer module draws above its numbers (also on
`globalThis`), or a widget below the editor without that footer. Zero
context: no tool text, prompt section or message changes; the provider
requests of a print-mode run were compared byte for byte against main.

**Sandbox.** The example extension's shape: `createBashTool(cwd,
{operations})` with commands wrapped by `SandboxManager.wrapWithSandbox`,
`user_bash` too. The module is a directory (`lets-code/sandbox/`) with its
own `package.json`, not a `pi` manifest, so pi does not load it directly; lets-code pins the version and runs `npm install` when the
installed one differs. Config merge: defaults, `~/.pi/agent/extensions/
sandbox.json`, `.pi/sandbox.json`, then the active role (`network: off`
empties the allowlist, `sandbox` overrides, `bypass` disables). Runtime and
pi are imported lazily so the extension loads, warns and leaves bash alone
when they are missing.

**MCP.** Nothing to build: pi's `builtin:mcp` reads `~/.pi/agent/mcp.json`
and `.pi/mcp.json`. Setup imports `mcpServers` entries from the standard
files of other clients without overwriting names pi already has.

**REA.** The case MCP cannot cover cheaply: REA's 170 tools and 14 KB skill.
In pi, any server in `mcp.json` adds a `mcp_servers` prompt line, turns on
codemode and spawns the server in every session, and pi reads only the user
and project `mcp.json`. So REA lives only in a child: the expert
`reverse-engineer` (`agents/reverse-engineer.md`, written by lets-code) runs
`pi` with `PI_CODING_AGENT_DIR=~/.pi/agent/rea/agent`: symlinks to every
entry of the main agent dir except `mcp.json`, `mcp-auth.json`, `skills`
and `sessions`, plus its own `mcp.json` with REA alone (compact schemas,
user env kept). Agent files may name an `agent_dir`, `skills`, an
`append_prompt` file, a `timeout` and a `requires` path, all checked
lexically to stay under the agent dir (or a trusted project). The child
inherits the `LETS_CODE_*` environment, so the same provider, guards and
mandate role apply; `LETS_CODE_SUBAGENT_DEPTH` + 1 keeps the subagent tool
out of it. The package is pinned and npm-installed by `rea/setup` when the
user enables the expert; output is capped at 50 KB like a subagent's. The
skill earlier versions used without subagents (and `REA=manual`) is gone:
a dormant expert costs only its entry in the expert line.

**Experts.** Some subagents are only useful with knowledge a model
guesses wrong (the Termux `am` that passes the uid check, REA's setup), and
only useful when the caller says the right things (the user's goal
verbatim; the artifact, the question, what the answer is for). Four
choices follow.

*Always known, short:* one tool whose line names the experts usable on this
machine, each with a few-word `use_for`, and the three actions; jobs,
states and templates come from `list`. Names alone were tried first and
failed: asked to bring an app to the front, the model ran `am` itself
(about 400k tokens) next to a tool listing `termux-device`. The entry is
kept to the name and a few words because there may be tens of experts:
past 900 characters the line switches to each expert's `keywords` (or the
first words of `use_for`), so the whole tool stays under 400 tokens at 20
experts (200 at 2, 260 at 6, 385 at 20; vLLM's tokenizer). A platform check
keeps `termux-device` out of a Linux session. A routing test in print mode
(prompts that should go to an expert without naming it, near-misses such
as "list files in Downloads" or "explain what am start does", and
unrelated ones) found termux-device 6 of 6 and no false trigger in 15;
reverse-engineer took the questions that need it and left one-command ones
(`--version`, `ldd`, `file`) to the model, which is the cheaper answer.
Saying "even quick ones" in the line raised it from 1 to 2-3 of 6 with
no new false triggers.

*A dispatch rule where the line is not enough:* a phone session still did
phone work by hand. Asked "launch email app" after an earlier turn in the
shell, it grepped package names, missed Gmail (`com.google.android.gm`) and
said no mail app was installed. An expert may carry a `dispatch_rule`, one
imperative line (up to 300 characters) that goes into the system prompt
while the expert is usable. termux-device's names the trigger: acting on
the phone or reading its state goes to it with the whole goal, and the
model's own commands only check the result. That costs 77 tokens per
request on Termux and nothing elsewhere. route-check with Termux
simulated (16 prompts: 7 phone tasks including the incident's wording, 6
near-misses such as "find my email in my dotfiles", 3 for the other
experts) went from recall 5/7 to 6/7, with no false trigger before or
after and the other experts' 3 of 3 kept. Adding "account or email
address" to the rule got 7/7, but pulled the dotfiles near-miss to the
expert and lost a neighbour, so that wording was not kept.

*What comes back runs:* a caller that gets code back from an expert
should not be the first to find it does not compile. The rule in the task
asks for the run; a rule alone is advice a small model may skip, so the
check that follows is mechanical: the run's own tool events, the last
successful write or edit of a runnable file (not docs, data or images)
with no bash call after it. That gets one more turn in the same child (the
process is kept for it, the turn is not reported to the main session as
the user's), its answer replacing the first. Any command counts, a failed
one too: the expert saw the failure, and judging which command proves
which file is the guessing a simple rule avoids. One turn at most, in the
time the task has left. `LETS_CODE_HANDBACK_CHECK=0` turns it off.

*Dormant until the user says yes:* an expert can install things (REA: npm,
160 MB) and run commands on a device, so only the user enables it, through
`ctx.ui.confirm` the first time a run needs it (or the model proposes
`enable`) or `/experts enable`; the model cannot, and without a UI the call
is refused with the way to do it. The yes is remembered
(`lets-code-state.json`, merge-safe like the thinking level and the trust
answer), a no only for the session. There is one switch for the feature
and none per expert: a flag and a config key per expert would not scale
past a handful. The old per-expert keys (`TERMUX=true`, `REA=true`) are
migrated once into the remembered state and then ignored.

*Templates:* a brief is an object of named fields, checked before anything
runs (a missing required field returns the template, so a bad brief costs
one short round trip instead of a wasted child), and rendered as one
heading per field in the child's task.

*One file per expert:* metadata lives in the agent file's frontmatter
(`expert`, `use_for`, `keywords`, `job`, `brief`, `platform`, `setup`,
`setup_note`), so a user's own is written the same way; `requires` and
friends make a dormant expert "not set up" instead of hiding it, and
`setup` is a script (REA's `rea/setup`, which later launches run too to
keep an enabled one current). A run goes through the subagents module's
`runAgent`, so progress, abort, timeouts, depth and concurrency are the
same. Expert files are never listed in the `subagent` tool, whose
description lists agents with their jobs, so nothing is listed twice; a
call there is pointed at the expert tool.

**Testing: a lead and its team.** The tester carried two things at once:
a QA discipline (risk, coverage, oracles, evidence, failure diagnosis) and
the browser and mobile tooling it was applied with. Terminal programs and
libraries got neither, the phone had no tester at all, and the factory's
test stage was skipped there. They are separate now. `tester` is the test
lead: the discipline, generalized beyond the browser (test basis and
static review, risk, levels, types, the standard design techniques,
HICCUPPS oracles, bite checks and negative controls, exploratory charters,
failure diagnosis, reporting), with workflows for verifying a change,
writing tests, testing an app, hunting bugs, diagnosing a failing test and
repairing a suite, and its own reach: the project's test framework, CLIs,
and terminal UIs through tmux. `ui-tester` keeps the browser and mobile
tooling and the web journey method (the tester before, renamed; its
runtime and the user's yes move over once). `api-tester` is new: APIs in
depth with curl and jq, no setup.

A lead that starts specialists needs a level a child does not have (a
child cannot start children). The agent file's `team:` key grants it to
that child alone: the subagents module spawns it with
`LETS_CODE_SUBAGENT_MAX_DEPTH` one higher and `LETS_CODE_EXPERT_TEAM`, its
generic `subagent` tool is left out, its experts module lists and runs only
the team (route: false members included), and the specialists, at the new
limit, start nothing. Only a user-level agent file can do this, never a
project's. The mandate's `tester` role is the developer's plus the expert
tool and a dispatch list of the team. The specialists are `route: false`:
the model routes testing to the lead, which keeps one entry in the
always-on line; the line's budget went from 900 to 1000 characters, since
Termux's nine routed experts were just over it. expert-lint knows `team`,
allows the expert tool with it, and no longer warns about overlap with an
expert the model never routes to.

**Tester (achilles' method, not achilles).** (Now `ui-tester`.) achilles is a QA
methodology for Claude Code: 24 skills of 8 to 95 KB, about 50 hooks that
gate an 8-phase pipeline, ledgers, reviewer subagents and a role kernel,
plus a pi adapter on a branch. Its harness assumes a frontier model that
can afford the reading and the gates; for a 27B child it would be context
and ceremony. What carries over is the method and the API underneath. So
`tester` ships the method as about 5,000 words a 27B can follow (a
550-word prompt, and references read per step: Steps API, mobile, order
of work and done criteria, composition, bugs and diagnosis), distilled
from achilles main @ 6384b5f with every harness, hook, ledger, schema and
Claude Code tool name taken out and mapped onto pi's seven tools. The
API is installed pinned, like REA's package: element-interactions 0.3.9,
element-repository 0.3.2, @playwright/test 1.64.1 and webdriverio 9.32.0
(element-repository's peer range is ^9.27). Two helpers replace what the
harness and achilles' browser CLI did: `e2e-init` (a test project from
the pins, installed from npm's cache that setup warmed, never overwriting
a file) and `peek.mjs` (URL, status, title, ARIA snapshot, console errors,
failed requests, screenshot: the selector source). Mobile: the Steps API
is Playwright-only and achilles' own lifecycle is web-only ("mobile
support is on the roadmap"), but element-repository resolves the same
named elements on Android and iOS through WebdriverIO, so mobile tests use
it directly; `mobile-check` reports what is missing instead of installing
an Appium stack. No agent dir: the child needs only its prompt and pi's
tools. `platform: linux, darwin` keeps it off Termux (Node says `android`
there), where Playwright has no browser.

**Acceptance judge (achilles' review roles, not achilles).** achilles
reviews work with gate roles inside its pipeline: a `workflow-reviewer`
(no shell) that turns a phase's exit criteria into a yes/no checklist with
evidence and a surgical fix per miss, a `task-reviewer` and an independent
`verifier` in the role kernel's change loop (only the verifier, which
neither wrote nor reviewed the change, may mark it complete), Stage B
reviewers that are fresh subagents with no stake in the work, the evidence
floor of failure diagnosis, and the negative control of ticket-driven
testing (the merge-base is the control; a test that also passes there
tests something already true). What carries over to a 27B child is the
criteria, not the gates: assume the claim is wrong, re-derive from the
artifact, per criterion a check that was executed and a control that must
fail, PASS / FAIL / UNVERIFIABLE with quoted evidence, no PASS from reading
alone, ACCEPT only when all pass, and never edit the work (separation of
duties). It ships as a 700-word prompt and two references read per step
(criteria into checks and the evidence ladder with test traps; negative
controls per kind of check), from achilles main @ 6384b5f and the review
roles of `release/0.2.0` @ d85fb1f and `contrib/achilles-lessons` @ 90e62c4.
Achilles' verifier may run only the test runner, which is too narrow for
an arbitrary project, and lets-code's `readonly` role denies test runners,
so the judge runs under a new built-in role, `reviewer`: any command, writes
only under the temp dir, no git writes, installs, recursive deletes or remote
shells. The starter `reviewer` agent moved to it from `readonly`, which
refused the tests its instructions ask it to run: one role for every agent
that judges work without changing it. A user's global role of that name
merges over it field by field, as for every built-in, so a manifest written
before it existed keeps what it set. The mandate is off by default, so the instructions and
`scratch-copy` (a copy of the work or of a revision as its own git repo,
dependencies linked, never touching the original) carry it there. No
setup and no platform limit: it needs only pi's tools. A panel is the
existing `runs:` with the same brief repeated; a `judges: N` field that
the runner expands and aggregates would be cleaner for the model but is
left for later, since it changes the generic runner for one expert.

**Expert builder.** Adding an expert had become a recipe followed by
hand four times (termux-device, reverse-engineer, tester,
acceptance-judge): frontmatter that lets-code's parser accepts, a few-word
`use_for` that routes, instructions a 27B child follows, refs read on
demand, a pinned setup with `--ignore-scripts`, a writer and its test, and
a routing measurement in print mode. `expert-builder` ships that recipe as
an expert, plus its tools as files the user can run alone. `expert-lint`
re-implements the parser's rules (same regexes as `parseAgentFile`;
`tests/expert-lint.test.mjs` checks the two agree on the same fixtures)
because the subagents module cannot be imported outside pi (typebox comes
from the host), and adds the checks for what fails silently: a setup with
nothing gating it never runs, a `use_for` past 100 characters is cut, a ref
the instructions never name is never read. CI lints every built-in with it
(they passed with warnings only: no `job` on termux-device, no `tools` on
reverse-engineer, a 401-character job on acceptance-judge); REA's setup was
the one that ran npm without `--ignore-scripts`, and now does not (no
package in its tree has install scripts). `route-check` is PR #38's and
#41's method as a script: one print-mode session per prompt in a scratch
copy of the agent dir (no state file, so every expert is dormant; no
sessions or installs), lets-code's own session variables scrubbed so the
nested session is a top-level one (`LETS_CODE_SUBAGENT_DEPTH` would
otherwise hide the expert tool), stopped at the first `expert` run/enable,
`subagent`, `write`/`edit` or 8 own tool calls, so no expert or task runs.
lets-code exports `LETS_CODE_LAUNCHER` so the helper starts the same
launcher. The builder's own `use_for` was measured the same way (13
prompts, fixtures for the files the prompts name): recall 4/6 with either
wording, no false trigger in 14 near-miss runs; the misses were "fix my
expert's routing" and "a built-in on a branch", which the model began
itself. Prompts that named missing files scored 2/6 before the fixtures
existed, so the prompt now says to create them. Its entry costs 25 tokens
in the line (97 to 122 on Linux, vLLM's tokenizer). A user-scope expert is
written without the lets-code line so launches never overwrite it; a
built-in is drafted in `expert-builder/work/draft` (a user's file of that
name would block the built-in) and packed into a writer function by
`expert-new pack`.

**Developer and reviewers (the factory's stages).** The software factory
runs a ticket through stages that each get a fresh context and a brief
built from artifacts (criteria, plan, diff, earlier findings), never the
transcript. Phase 1 adds the three stages lets-code did not have, built
with the expert-builder's method (drafted in a scratch agent dir, linted,
route-checked, packed with `expert-new pack`). Their final messages are an
interface for a program, so each is fixed: the developer's first line is
`STATUS: PLAN|DONE|BLOCKED`, then fixed headings (changes; tests with exit
codes; `C<n>: covered by <test>`; `<id>: fixed: <how>`); the reviewers'
first line is `VERDICT: APPROVE|REVISE`, REVISE exactly when a blocker or
major is open, then one line per finding (`R<n>` or `D<n> | severity |
file:line | ...`) and `R<n>: FIXED|OPEN` for a re-check. Ids stay stable
across fix rounds, so the engine can see a finding repeat and stop. The
two reviews split by question, not by depth: does the code do what the
criteria say for every input (expert-reviewer: it reproduces suspects with
a script under the temp dir), and does it fit how the codebase already
does things and stay cheap to change (design-reviewer: a finding needs a
convention or a concrete cost; bugs it sees go to a note). Whether the
criteria are met stays with acceptance-judge, which runs negative controls;
the reviewers do not. Both use `reviewer`. The developer needed a role the
built-ins lacked: `auto` lets it write anywhere, `ask` would prompt a child
that has no UI. The new `developer` role has the file tools, writes only
in its working folder and the temp dir (outside is denied, not asked),
and denies git writes (the caller commits after the user's checkpoint),
installs, recursive deletes, sudo and remote shells. The phase-2 engine
runs it with the run's worktree as its working folder (`runAgent`'s cwd).

Routing was measured with route-check on a toy repo (a ticket with four
criteria, an approved plan, a feature branch with seeded bugs), 6 positives,
6 near-misses and 2 or 3 neighbours per expert, thinking low, each file run
twice since one run varied by up to three prompts. The reviewers route at
3 to 5 of 6 with no false trigger in any run and no task taken from another
expert. The developer did not route: 2 of 48 over five wordings, the model
implements tickets itself (writes after a few reads), and with its entry in
the line acceptance-judge's recall fell from 22/24 to 15/24 (its misses
became the model's own checks, not the developer's). So an expert can now
say `route: false`: it stays out of the always-on line and its
dispatch_rule out of the prompt, `list` and `run` are unchanged, and
expert-lint skips its line cost. The developer is the first; the factory
dispatches it by name. With the two reviewers the line grows by 38 tokens
(122 to 160 on Linux, 118 to 156 on Termux, vLLM's tokenizer), 707 and 685
characters, under the 900 where entries shrink to keywords; no dispatch
rule. The bodies (about 750 to 820 tokens each) and the two checklists
(730 and 870) reach only the child.

A live run of each on the toy repo (thinking low, `--mandate`): the expert
reviewer confirmed both seeded bugs (31 days instead of 30, rounding to
nearest instead of down) as blockers with a reproduction each, plus the
missing tests, and said REVISE; the design reviewer flagged the inlined
discount table against the plan's module layout and the missing test
file, and passed both bugs on under Notes; the developer followed the plan
(a new module, one test per criterion, 5 of 5 passing), left the change
uncommitted and reported each criterion's test. The first line came first
in two of three runs once the prompt said nothing may precede it; the
third put one sentence before `VERDICT:`, and finding lines come wrapped
in backticks, so the engine looks for the first `^STATUS:` / `^VERDICT:`
line and strips backticks rather than trusting the first line.

**Software factory (the engine and its expert).** One ticket goes through
stages that each get a fresh context and a brief built from artifacts, so
no stage sees another's transcript and the main session sees one line per
stage. The engine (`factory.ts`) is a state machine over a ledger on disk
(`~/.pi/agent/lets-code-factory/<id>/ledger.json`, written atomically after
every step): intake, plan, build, expert-review, design-review, test,
judge, regression, done, plus `waiting` for one of five checkpoints
(criteria, plan, result, a stuck fix loop, a blocked stage). Briefs are a
pure function of the ledger (`briefFor`), which is what keeps the
conversation out; a test shows every word of every brief across a run
comes from the ledger or the engine's own template text. Replies are
parsed by line, not position: the first `STATUS:` / `VERDICT:` line
anywhere with backticks and bold stripped, finding lines by their id
prefix, the judge's `C<n>: FAIL|UNVERIFIABLE`, and a reply without its
STATUS line by its `## Plan` / `## Changes` heading (the live runs had
both a status line placed last and none at all). Fix rounds send only
blocker and major findings, rerun the stage that failed, and stop at five
or at a finding id the developer was already sent, since a fix that did
not stick will not stick the sixth time either: the user decides. The
regression is the engine running the suite itself and comparing with the
baseline from intake, so a suite that was already red is reported, not
blamed on the change. Each run has its own worktree and branch from the
user's HEAD; the branch is `pi/factory-<id>` because the git guard in the
children refuses edits off `pi/*` branches, and the guard's checkpoints
(`refs/pi-checkpoints`) leave HEAD alone, so the diff is always taken
against the base commit and the approved result becomes one commit from
the base (`write-tree`, `commit-tree`), whatever the children did to the
branch. Without a UI every checkpoint pauses the run; `resumeRun` asks it
again, and a run killed mid-stage reruns that stage.

An expert is a child process, and a child cannot start children, so the
factory cannot be an ordinary expert. The agent file says `runner:
factory`: it keeps the routing entry, the job, the brief and the enable
dialog of every expert, and the experts module, instead of spawning a
child, calls the factory module's `runExpert` in the main session inside
the same `detachable` wrapper, so switching sessions mid-run behaves as for
any expert call. Its body documents the pipeline and is never a prompt; an
unknown runner rejects the file. The stage experts are enabled with one
dialog the first time. The `/factory` command (start, resume, list,
status) costs no context: commands are not in the model's prompt.

Measured while the Qwen server was down, against the Claude proxy
(claude-haiku, thinking low), main and this branch on the same backend:
route-check gave software-factory recall 5/6 and 5/6 with no false trigger
in 18 near-miss and neighbour runs (the miss, "have the developer, both
reviewers and the judge do it", went to developer by name); the existing
experts routed the same within a prompt or two of main, and none of their
prompts went to the factory. Its entry costs 29 tokens of the prompt
(4701 to 4730 on one trivial request, the proxy's usage, Claude's
tokenizer). A live run on a toy signup ticket went through one fix round
(a major expert-review finding: C3 untested through invalid then valid
input), the tester's Playwright tests in Chromium,
the judge and the suite, while the user switched into the running stages
in place and back.

**Core memory.** A memory the harness keeps so a session can find what
earlier ones decided and learned without carrying it: one store per project (the nearest
`.git` up from cwd; a worktree's `.git` is a file naming the main
repository, read without a subprocess, so a factory run's worktree and
the user's checkout share one memory and the worktree's paths are read
as the main checkout's; else cwd) and one
global, under `~/.pi/agent/core-memory/`, next to pi's sessions, because
entries point at session files and run records that live there. An entry
is one dated line with a kind, a gist of at most 200 characters and
pointers (`file:line`, `run:<id>`, `factory:<id>`, a session file). The
store is JSONL (`memory.jsonl`, atomic, 600) with an in-memory index from
each pointer to its entries; `memory.md` next to it is rendered from the
store for the user and read back by `#id` when it is newer, so the file is
editable by hand and the parse is never ambiguous (a JSONL line carries
the id, a Markdown line only displays it). Nothing of the store is in the
system prompt: a first design put a budgeted live file there, and was
replaced by one line (the memory exists, how many entries, the last date,
the tool searches it) plus the three newest headlines within 150 tokens,
computed once a session so the prompt stays cacheable; a child session
gets the line only. Measured on Claude
through the proxy (one-shot sessions, the usage counts of the first
request): 5048 input tokens without the feature, 5538 with the line and
the tool, 5664 with three headlines, so 490 for what is always there and
126 for the headlines; the 3.6-characters-a-token estimate says ~60 for
the line and ~275 for the tool, undercounting the schema, which Claude
tokenizes at nearer 3 characters a token. The tool is most of the cost
and the same order as the expert tool's. Retrieval is
the `memory` tool: `search` matches every term against the gist, the
pointers, the kind, a date prefix or the id (no scoring to tune; the store
is hundreds of lines, not thousands); `open` follows a pointer (a file
around its line, `report()` of a factory ledger, a run record's reply, a
session's first message and last reply). The user's view is `/memories`,
a list in pi's selector, the dialog every other feature uses: it draws one
option a line and knows no paging or truncation, so the module cuts each
row (date, kind, gist, a pointer summary) to the terminal width and pages
by fifteen with "N more" rows that move the window; a row opens the entry
with its pointers and the actions (open a pointer, edit the gist, forget),
and esc backs out one level, so the whole thing is two loops over
`ctx.ui.select` and no key handling of its own. The one automatic path is a
lookup in the index after `read`, `edit`, `write`, `grep`, `find`, `ls`
(their `path`) and an `expert` call that resumes a factory run: a hit adds
one trailing line to the tool result naming the count, not the entries.
`bash` is not lexed for paths. The memory holds what is significant
later: decisions, non-obvious facts, preferences, where something lives,
and a significant goal reached or a piece of work wrapped up. Never the
steps on the way. A first design had the harness write an entry, without
a model call, whenever a factory run, a subagent or expert run, or a
session ended. On real work that filled the store with steps: a
10,000-word essay written by ten subagents left ten "subagent general
done: Write section N" entries, crowding out the decisions and
preferences the memory is for, while the same facts already live in the
run records and session files. Significance needs judgement, so the
writers are now: the model's `remember` (with `by: user` when the user
asked, their words as the gist), steered by the tool's description and by
the always-on line, which asks the top session for decisions, facts,
preferences and, once a request is wrapped up, its result if significant,
never the steps; and the harness alone where work is wrapped up with no
model in the loop: `factory.ts` when `advance` ends done (planned, built,
reviewed, judged, committed; a stopped run is not wrapped up). A child
session's task is a step of its parent's: its line says so and its
`remember` refuses `kind: work` (the parent records the result). The step
entries an earlier version's harness wrote (a `run:` pointer, a session
pointer, a stopped factory run) move to `archive.jsonl` when a store is
opened, whatever their age, so nothing is deleted. Dedupe is by identity pointer (a
run, factory or session file) or by normalised gist, updating in place. Work
and pointer entries untouched for 120 days move to `archive.jsonl` at load
(decisions, facts and preferences stay; searched with `archive: true`). A
child session (`LETS_CODE_SUBAGENT_DEPTH > 0`) reads and may `remember` a
decision, a fact or a preference. Not done: entries are not scored by priority (dates
and kinds are enough to archive by).

**Sessions and messages (#79).** Two sessions in one repository had no
way to tell each other anything: one's edits were reverted around the
other's commit, and the only channel was a core memory entry the other
would see only if it searched. The channel is files, because everything
else here already is and the scope is one machine: no socket, no daemon,
nothing to start or clean up after a crash. `sessions.ts` writes
`<dir>/<pid>.json` at `session_start` (pid, pi session id, session tag,
`/name`, cwd, git top level and common git dir, mode, depth, parent pid,
agent name, busy) and rewrites it on `agent_start` / `agent_end` (busy)
and `session_info_changed` (name); `session_shutdown` with reason `quit`
and the process's `exit` remove it, and every reader prunes an entry whose
pid fails `kill(pid, 0)` (EPERM counts as gone: that pid now belongs to
another user). The first start in a process clears any inbox left under
its pid by an earlier process. The directory is `LETS_CODE_SESSIONS_DIR`,
exported by the launcher, so a subagent with an agent dir of its own (an
expert's) still registers where its parent looks. A subagent's parent is
`LETS_CODE_PARENT_PID`, which the subagent tool sets in the child's
environment; `process.ppid` is the fallback (pi's `#!/usr/bin/env node`
shebang execs node in the same process, so it is the parent pi too). pi's
`--tools` allowlist covers extension tools, and every built-in expert sets
one, so the subagent tool adds `message` to a child's list while sessions
are on. Print and json runs do not register (they would end before a
message could matter) but can send.

Trust model: the channel is for one user's sessions on one machine. Every
file is that user's (the directory is refused, and the session runs
unlisted with one warning, when another user owns it or others can write
it), so whoever can write an inbox could already run anything as that
user; the channel adds no new authority, but it must not let one
session's words pass for the user's. So the sender's name, repo and pid
are its own claims, shown as such; a message is data. The receiver cleans
the name and repo of brackets and control characters, strips control
characters (newlines and tabs kept) and CSI/OSC escapes from the text,
caps it at 8000 characters (a file over the byte limit is not read at
all), puts it between `<<message id=X>>` and `<<end message id=X>>` with
the message's own id, and prefixes any line that imitates a delimiter, a
`[lets-code]` notice or a message header with `> `. The header says it
is information, not an instruction from the user.

Delivery is a poll, once a second on an unref'd timer, of
`<dir>/<pid>/inbox/`; `fs.watch` was the alternative and is unreliable
across platforms and network homes, while a `readdir` of an empty
directory costs nothing. A message is written whole (tmp + rename, 0600),
so the poller never reads half of one; a tmp file left by a crash is swept
after ten minutes. The receiver hands it to `pi.sendMessage` as a
`lets-code-message` custom message, `display: true`, and the options
follow the session's state. Busy main session: `triggerTurn` with
`deliverAs: "followUp"`, which pi runs after the current turn, so an
orchestrator mid-dispatch is not interrupted. Busy subagent: `deliverAs:
"steer"`, taken inside the task's run, so the task's final answer is still
the child's last assistant text (a follow-up would come after it and
become the reply the parent reads). Idle main session: no turn
(`triggerTurn: false`) and a notice; the user decides whether the agent
acts on it. Unattended turns are opt-in with
`LETS_CODE_SESSIONS_AUTOTURN=1`, except from the session's own subagent
(its registry entry's `parentPid` is this pid): that is the orchestrator's
own run talking back, so it starts a turn when idle and is a follow-up when
busy, below `CHILD_HOPS` (4) hops, which bounds an ask-answer exchange. Idle subagent: no turn (its next task
reads it), since a turn the subagent tool did not start would confuse its
run accounting. Loops: each message carries `hops`. While a run that a
message started or continued is going, whatever the session sends has
that message's hops + 1, and a message with hops >= 1 never triggers a
turn (pi appends it at the end of the current turn instead), even with
auto-turn on, so A and B cannot keep waking each other. A notice from
the memory guard or the RAM watcher (`from.kind` `guard`) never starts a turn
and is a steer when busy, so it lands right after the tool call that died. The receiver then
writes `<id>.ack` with `seenAt` and removes the message; an id once shown
is kept in a per-process set, so a message whose file could not be
removed is not shown twice. The sender polls for the acks until `wait`
runs out and reports delivered, queued (the file stays; it is shown at
the next poll) or undeliverable. An ack nobody collected is removed after
ten minutes. While the main session shows a subagent's own session
(`/subagents`), it holds its messages, as the subagent tool holds its
reports.

`to` resolves against the live entries: digits are a pid; then an exact
pi session id or session tag; then a pi session id prefix of six or more
characters; then a name or agent name, case-insensitive (every match
receives it, and the result says how many matched); `parent`, `children`
and `repo` (the same common git dir, so a factory worktree and its
checkout share a channel). The sender is never its own recipient. The
tool is one (`message`, with `action: list`) rather than two to keep its
schema in context small. `lets-code sessions` and `lets-code message` are
the same protocol in python3 for a shell or another tool; they need no
pi.

**Claude Code adapter.** Automatic: the launcher switches it on only where
the project's `.claude` (up to the git root) has hooks or workflow scripts,
the parts that need the adapter to work at all; skills and commands alone
leave the folder to pi. It then takes that project's `.claude` only. The
user's `~/.claude` is opt-in (`CLAUDE_CODE=all`): taking it everywhere
brought hooks and skills written for Claude Code into every folder, and
claude.ai's synced skills, two copies of each, as pi skill conflicts. The
home folder's `.claude` is never a project. No converted copy, because it
would go stale: every source is read where Claude Code keeps it, at each
start. pi already loads a directory's `AGENTS.md` or `CLAUDE.md`, the
first it finds; the adapter edits `contextFiles` in `before_agent_start`
(the same list every turn, so the prompt never changes mid-session) to add
what Claude reads and pi does not, in Claude's order, imports after the
file that names them. Skills go to pi through `resources_discover`, so pi's
own loader and prompt format apply; commands, skill and workflow names are
`registerCommand`s whose handler expands the template and sends it as the
prompt (in print mode it waits for the run, which ends the process
otherwise). Hooks map onto pi's events one to one where pi has the moment:
`tool_call` (PreToolUse; `updatedInput` mutates `event.input`, translated
from Claude's argument names), `tool_result`, `input` (UserPromptSubmit;
exit 2 returns `handled`), `before_agent_start` (their context as one
custom message beside the prompt, labelled as the user's hook output: an
unlabelled block read as an injection to a grounded model),
`agent_before_settle` (Stop: `continue` with the reason as an entry, at most
8 times per prompt, `stop_hook_active` after the first), `session_*`. Trust
cannot come from pi's `isProjectTrusted()`, which is true for any folder
without `.pi/` resources, so the adapter reads Claude's record, pi's
`trust.json` and its own answer, and hands the decision to subagents
through `LETS_CODE_CLAUDE_TRUST`. Permission rules are judged after the
hooks, on the final input: deny and ask still apply after a hook's allow,
as in Claude Code, and an allow only marks the call
(`globalThis.__letsCodeClaudeApproved`) so the mandate does not ask again;
the guards that run after it are unaffected. Workflow scripts run in a
`node:vm` context, the body wrapped in an async function; each `agent()` is
the subagents module's `runAgent` with a generic worker prompt, behind one
queue of `LETS_CODE_SUBAGENT_CONCURRENCY` slots. The `workflow` tool is
registered only where scripts exist, and its section joins the prompt only
when a prompt matches a script (strict: 0 of 124 real prompts matched five
sample workflows).

**Outside children.** A pi package (a QA tool) ran its orchestrator and
experts as `pi -p --mode json` processes of its own. They inherited the
session's environment, so each loaded lets-code whole and behaved as a
main session of its own: no entry in the registry (print mode did not
register), nothing in the view (it knows only `runAgent`'s children, so
`/subagents` said there were no runs while the user asked "status?"
three times), and Claude Code hooks fired SessionStart, UserPromptSubmit
and Stop per expert. The fix is a lineage decided once per process in the
extension index, before any module loads: every lets-code pi exports
`LETS_CODE_OWNER_PID` (itself); a pi that inherits a live owner other than
itself, at depth 0 and headless (`-p`, `--mode json|rpc`), is that owner's
outside child (`LETS_CODE_OUTSIDE_OF`, `LETS_CODE_OUTSIDE_NAME` from its
`--name`). The environment carries it through whatever started the process
(an extension's `spawn`, a tool's shell), which a process-tree scan from the
owner would not: it would have to guess which session file belongs to which
pid when several share a directory, as an orchestrator and its experts do.
The launcher clears the lineage, so `lets-code -p` run from a tool is a
session of its own, as `claude -p` from Claude Code's Bash is. An outside
child registers even headless, with `outside: true`, its owner as
`parentPid` and its session file. The owner's subagents module polls the
registry (1 s) for outside children below it, transitively (an expert's
parent is its orchestrator), and adds each as a run whose events come from
its session file, read from the last offset and up to the last complete
line; it ends when the pid is gone. Such a run is shown in place only,
never through `switchSession`: the view's copy is `<file minus .pi.jsonl>
.view.jsonl`, which for another tool's file name is the file itself, and
pi would then append to it. It is read-only (no RPC channel; what would
act on it gets a notice), and `x` sends SIGTERM. It is not persisted under
`lets-code-runs` (the file is its tool's).

**Hooks for agents.** Claude Code fires a subagent's hooks in the main
session's context: its `session_id` and `transcript_path`, with `agent_id`
and `agent_type`, SubagentStart/SubagentStop (matchers on `agent_type`,
`agent_transcript_path` on SubagentStop) and no SessionStart, Stop or
UserPromptSubmit for it. lets-code's children run their hooks in their own
process (the only place their tool calls are), so the main session exports
`LETS_CODE_HOOK_SESSION_ID` and `LETS_CODE_HOOK_TRANSCRIPT` at its
`session_start` (and again on `/new` or `/resume`), the subagent tool sets
`LETS_CODE_RUN_ID`, and a child (depth > 0, or an outside child) builds the
payload from them. A hook that keeps state per session (a ledger, a phase
tracker) now sees one session with agents in it rather than unrelated
sessions. SubagentStart's context goes to the agent and SubagentStop's
block keeps it going, as in Claude Code. The `expert` tool is `Agent` when
it starts one (`run`), so an `Agent`/`Task` matcher sees expert dispatches
as it sees `subagent` ones; `list` and `enable` keep the tool's own name.

**Claude Code sessions.** The user asked a lets-code session to message a
Claude Code session in the same folder; `message` knew only lets-code's
registry, and the agent fell back to writing into the session's tty, which
is its output, not its input. Listing uses `claude agents --json`
(documented for scripting; every interactive and background session,
whatever its folder; 0.1 s), falling back to Claude Code's records
(`~/.claude/sessions/<pid>.json`) when `claude` is not on the PATH, and
inspect reads the transcript under `~/.claude/projects`. Delivery does not
use Claude Code's messaging socket: its documentation gives the socket and
an auth line but not the message format, and its peer channel tells human
turns from peer ones, which a guessed frame must not get wrong. Hooks are
the documented way in, so lets-code writes the message to a file inbox per
Claude session id (`<sessions dir>/claude/<id>/inbox`, the same files and
acks as its own) and `lets-code claude-hook install` adds one small script
to Claude Code's user settings: PostToolUse and UserPromptSubmit return it
as `additionalContext`, Stop returns `decision: "block"` with it as the
reason (not when `stop_hook_active`; not for a reply, hops >= 1, the same
rule that keeps two lets-code sessions from answering each other forever),
and an `asyncRewake` watcher started at SessionStart and Stop exits 2 with
it, which wakes an idle session (one watcher per session id: a newer one
replaces the older through `watch.pid`). Each message is claimed by a
rename before it is shown, so two hooks that run together never show it
twice. The script is its own file because Claude Code runs it on every
tool call: parsing the 20,000-line launcher each time would cost more than
the check (one `isdir` when the inbox is empty). The text is framed as
data, with the command that answers it; run from that session's Bash
(`CLAUDECODE=1`), `lets-code message` finds the Claude Code process among
its ancestors and signs the reply as that session, so the lets-code side
can answer by pid.

### Researcher

The researcher expert answers open questions from the web, so it needs
what pi does not have: a search and a fetch. Its `bin/web` is one Python
file on the standard library (urllib, html.parser, threads), which runs on
Termux as on Linux; its plain search parses a public HTML search page
(the lite page as a fallback), and the endpoints are environment variables
so the unit test serves fakes on 127.0.0.1.
The method is the information-gathering loop of a staged pipeline,
generalised: plan sub-questions, fan out (all queries in one call, fetches
four at a time), dedupe (a ledger keyed by canonical URL; syndicated
copies count as one source), score sources with a fixed rubric, verify
each claim against two independent sources or one primary source about
itself, tag every claim with source ids, keep vetoes and unknowns honest,
and cache the state (plan, claims, ledger, page text, searches) in a
folder a later run resumes from. Fetched content is the trust boundary:
the helper fences it as untrusted, drops hidden elements and comments,
counts what it dropped and flags instruction-like lines, and the
instructions forbid acting on page text or following its links off the
organisation's own site. robots.txt is read strictly (longest match, a
tie goes to Disallow, `*` and our token both apply, an unreadable policy
allows one plain fetch but no browser-header retry). The role is
`researcher`: the `reviewer` role (network on, writes only under the temp
dir, which is where the state folder lives) plus a `browser-direct`
command group it denies: `playwright`, `playwright-cli`, `@playwright/cli`
and anything naming the runtime, the CLI daemon, Playwright's browser
cache or the profile, so the child reaches the browser only through the
helper's allowlist (with `MANDATE=true`; the helper's own checks apply
either way). Context: its entry adds 23 (160 -> 183 on Linux, by the server's tokenizer) tokens to the
always-on expert line; the child's prompt section is 1043 tokens; the
three refs (939, 737 and 883 tokens) are read on demand. Routing (route-check,
thinking low): recall 11/12 over two runs of 6 positives, and none of 24 near-misses (local-code questions for the model, general or scout, a licence explained from knowledge, a one-line edit, a phone task, unrelated prompts) went to it, precision 100%. The neighbours' prompts it never took; their misses went to the model itself, as on main (a 6-prompt regression file run three times each: tester 6/9 with it, 7/9 without; acceptance-judge 7/9 both).

The browser came after two measurements. The plain HTML search page
rate-limits after a few bursts (a live run lost search after four
queries), and a self-hosted Firecrawl did not fit the dev box (a Pi 5 with
8 GB): about 3 GB idle for its API's ten Node workers, swap full, and
memory limits not enforceable on a kernel booted with memory cgroups off.
The Playwright CLI drives one Chromium for the whole machine instead.
The fetch order is site API or raw files, then a plain fetch, then the
browser, which the helper picks itself (empty, refused, bot wall, login
wall, a JavaScript shell under 200 characters with a script tag, or a
domain in `logged-in-domains`). Safety is enforced in the helper, not
only the prompt: one `pw()` runner allows six CLI commands, `eval` only
of the helper's two extractor functions, and `goto`/`open` only of
http(s) URLs; private hosts are refused for plain and browser fetches
alike (the dev box also runs other browser-control
services on localhost). The CLI writes snapshots and console logs into
its output dir; the helper points that at a private work dir and empties
it after every call, since they hold page text. Logins are by hand
through the CLI's own dashboard (a live screencast with an interactive
mode, bound to 127.0.0.1, reached over an ssh tunnel): `web login` only
runs in a terminal, waits for Enter, then waits 35 s so Chromium writes
its cookies to disk (it does every 30 s; a close right after a login lost
it in testing), and closes the dashboard again. The CLI keeps a session
registry per install, so the dashboard and the helper must use the same
CLI. The setup never fails the expert: on Termux, without npm or when a
download fails it records why and the helper falls back to plain HTTP.

### Video

The video expert works on a video file with the models the user already
serves: a scan checks a screen recording, an analysis turns any video into
a transcript, a summary and a script. lets-code knows that server
(endpoint, model id, whether the model sees images: the `vision` probe),
and hosted video checks and transcription are metered, so a job on the
user's own box is the fallback, or the default. It was `video-scan` while
it only scanned; the old agent file and helper are removed on launch when
lets-code wrote them, and `lets-code video-scan` still dispatches.
Its `bin/video` is one Python file on the standard library, as the
researcher's `bin/web` is; decoding is ffmpeg's, found on PATH and named
in the error when missing (lets-code installs no system packages).

The interface is a hosted scan service's, so a caller can swap it in:
`submit` prints an id and starts a detached worker, `status` and `result`
are polled, `run` is all three in one process. The state is a folder per
scan, and each stage leaves what the next one and a later resume read:
the sample plan (`samples.json`), the sample images, one file per
reading, then `scan.json` and `report.md`. A worker rewrites
`status.json` every 5 s; a scan whose status is 30 s old and not final
is shown as interrupted, without asking the operating system about a pid
(which Windows cannot do safely). `resume` reads only the samples that
have no reading yet.

Sampling compares, it does not hash. A perceptual hash of 64 bits does
not see a caption change, which is the thing to time; so one ffmpeg pass
scales every 0.1 s of video to a 160x90 grey grid (area averaging, 14 kB
a grid, streamed: a few dozen grids are in memory at most), and two grids
differ when more than 0.2 % of the cells moved by more than 16 of 255: a
new caption line or a toast does, a cursor, a clock or compression noise
does not. Each grid is compared with the first grid of its segment (not
with the one before it, so a slow drift cannot pass unnoticed). At a
regular sample (every 0.5 s) the dedupe threshold applies, between them
the scene threshold (the same by default); with `--scene 0` only the
regular samples are decoded. That one mechanism is both the dedupe (a
static minute is one segment, one call) and the scene detection (a screen
of 0.3 s between two samples is a segment of its own). What it would cost
on moving pictures is bounded by a rule on segment length: a segment as
long as the interval, or a shorter one standing alone between two such
segments, is a screen and gets one sample from its middle; shorter
segments in a row are motion and are read at the regular samples only,
and a run with no regular sample in it is a transition nobody reads. A
screen whose grid matches one of the last 64 sampled reuses that sample.
Sample times come from grid indices, so the same video and options give
the same plan; the images are cut afterwards by time (`-ss`, 50 ms into
the grid's cell). Times are therefore known to one step, and a hold
within half a step of its limit is not flagged.

Reading is one `chat/completions` request per sample: a fixed prompt, the
image as a data URL (JPEG by default, PNG on request), temperature 0,
thinking off as in the vision probe (dropped and retried once if the
server refuses the field). The answer is parsed leniently (code fences
and prose around the JSON object are dropped); an answer with no JSON
object is kept as a `scan-gap` finding instead of being counted as a
clean frame, so a model that cannot follow the format never yields
`pass`. Requests go through an opener that refuses redirects: frames
reach the configured endpoint or nothing. The key comes from the
environment (`LETS_CODE_TOKEN`) and is in no file of the scan. The cost
guard is a count taken after the plan and before the first request
(samples without a reading, plus one for step matching); over the cap
the scan fails having sent nothing.

The checks are arithmetic on the timeline, except two. The first real
run (three 100 s reproduction videos with storyboards, a 27B vision model
on vLLM: 27 to 37 calls a video, every caption read verbatim) changed
three of them. A caption's hold was the span of segments whose `caption`
field read the same; but when a title card and a step caption share a
frame the model puts one of them under another field, and which one
varies, so both `short-caption` findings of that run were false. Now the
model is asked for `captions` as a list, and a caption is on screen in
every segment whose reading holds its text in any field (equal, contained,
or 0.9 similar, without case and punctuation); a caption absent for a
second at most is one stretch, and the hold is the time it showed. The
expected captions seed the table, so a caption the model never filed as
one is still timed. A dead stretch was any static segment over 10 s, and
all seven in that run were captions of 25 to 33 words still being read;
now the time the captions on the segment still need is taken off first
and the limit is 5 s, which left the two real waits. A flashing screen
must hold a static segment: a page whose title is read once while it
loads is not a screen that flashed by. The screen runs are still built
from titles, and the prompt asks for the page's own heading rather than
the product name, which varied.

The two judgments are text-only requests. Matching a plain expected step
to a segment is one request over the timeline, with a shared-words match
as the fallback when it fails; a storyboard's captions, screens and card
titles are matched without the model, and one that is not found is not
handed to it. The claim check answers what a reviewer of a reproduction
video asks first: the caption is there, but does the screen show what it
says? One request per step caption carries the caption and the readings
of its segments; the model lists the caption's factual claims and marks
each shown (with the segment and the text), contradicted or not visible.
Contradicted fails the video, as a missing step does; not visible is a
finding only, since a reading is not the whole frame. On the same real
video it confirmed all ten claims of six captions with the right segment
("the status card says Pending": segment 26) once the prompt said
that an instruction claims nothing: before that, "click Add new item"
became a claim that the button is shown. A second run on all three videos found one wrong "shown" and two
wrong "not shown", each fixed in the request rather than by more calls.
The wrong "shown": "the downloaded file ends with {signature_employee}"
had been cut down to "the screen shows {signature_employee}" and found on
the app's own paste list; the prompt now keeps a claim's subject and
place, and counts a segment only when its reading is that subject. The
proof was on the evidence card shown after the steps, titled "Step 6:
...", so a later segment whose title or card text carries the caption's
step label is added to that step's readings, marked as its card; that
also settled a claim the step's own screens could not show. And the
helper checks the citation itself: a "shown" whose quoted text is not in
the reading of the segment it names becomes not visible. A claim about
colour ("the yellow badge") is `cannot_tell`, with no finding: the
readings hold text, and an image call per such claim is not in the cost
guard's count. After that the three videos gave 25 claims shown, each
quoting text that is in the segment it names (the three earlier mistakes
among them, now right), and that one `cannot_tell`. The answers are kept in
`checks/`, so a resume asks none twice, and they are counted in the cost
guard, which a storyboard makes possible: the captions are known before
the first call. Without a storyboard there is no claim check.

#### An analysis

The analysis reuses the scan's machinery and adds two sources and three
texts. Pictures: the same sampling, with a coarser change test (2 % of the
cells: filmed footage is never still, and 0.2 % would make every tick a
segment) and an interval from a frame budget (the length over 150, at
least 1 s), so a ten-minute video costs about 150 readings however much
moves; each reading is one image call with a prompt for any picture (kind,
title, captions, other text, what is seen), and consecutive readings that
say the same are one shot. Sound: ffmpeg cuts 16 kHz mono 16-bit WAV
chunks of 10 minutes (about 19 MB, under the 25 MB OpenAI limit) and each
goes to the speech endpoint as multipart; the OpenAI route
(`/audio/transcriptions`, `verbose_json` with segments) first, a
whisper.cpp server's `/inference` (times in centiseconds) when the first
answers 404, and the route that worked is kept for the next chunk. The
speech endpoint is lets-code's `SPEECH_URL` (with `SPEECH_MODEL`,
`SPEECH_TOKEN`), handed to the helper as `VIDEO_SPEECH_*`; with none, the
chat server is asked, since vLLM serves Whisper on the same route, and a
404 there means no transcript, said in the notes, not a failure. A speech
URL given by hand that has neither route fails the job: that is a wrong
setting, not a missing feature. The chunks' answers are kept (`speech/`),
the WAV files are not.

The texts are text calls whose answers are kept (`writing/`), so a resume
asks none twice. The summary is one call over the transcript and the
timeline as timed lines; past `VIDEO_TEXT_LIMIT` characters (120 000) the
video is cut into parts at a line's time, each part summarised with its
chapters, and one more call joins the parts' summaries (the chapters are
the parts', in order, not rewritten). The script is one call per five
minutes, which divides that part into scenes (heading, what is seen, text
on screen); the transcript is then placed into the scenes by its start
times by code, so the script's spoken lines are the transcript's, word for
word. Without pictures (`--no-frames`, a text-only model) the chapters are
the scenes and no script call is made. The answer to `--question` is one
call over the same lines, thinned to fit. The cost guard counts readings
and an estimate of the text calls (the parts from the length and the
number of readings) before the first call; transcription is not counted,
it is not a model call on the chat endpoint. Not done: speaker names
(Whisper does not diarize; the script says `VOICE`), audio events,
translation.

#### The PDF article

`video pdf ID` turns a resolved analysis into a short read that can be
shared like a news page. One text call writes it as JSON (kicker,
headline, dek, key points, three to five sections, an even number of
figures, a pull quote, an assessment when the job had a question, a
footer naming the primary sources) from the summary, the transcript and
the timeline with their times taken out; code fills the one template and a
headless Chrome, Chromium or Edge (`VIDEO_CHROME`) prints it, with a
profile of its own in the temp dir. English is the default; `--language`
names another, and the page's labels come in that language. The article is
about the subject, never the source: a check for the words that name a
video (video, clip, footage, episode, presenter, narrator, viewer,
`[m:ss]`) and one for figures the source never states (every number in
the article against the numbers in the source) share one rewrite of those
sentences, and what is still there is reported, not hidden: on the first
real article the model invented a bill number for the footer, the check
named it, and its rewrite kept it, so the expert lists it under Gaps. The layout is the one a first hand-made article
settled on after three rounds of review: the margins on `@page` with the
page's dark background (margins on a box print only on the first page, and
white around a dark box), blocks kept whole, no heading at a page's foot,
three lines either side of a paragraph break, and a short read: at most
three pages (that first article printed to three), the last at least 45 %
full. Before printing, the page is laid out on screen at the page's width
and a script breaks it as the print would; the estimate matched the
printed PDFs within a few points (95 % and 71 %; under zoom, 88 % and
6 % against 88 % and 4 %). The fit is typographic first, as the hand-made
one was: the page's type and spacing scaled (`zoom`, 0.85 to 1.12, the
scale nearest the template's that fits). Only where none fits does one
call shorten the article or add a section of substance (never more
whitespace), each kept only when it fits better. A 27B model asked to
shorten its own article returned it unchanged, and asked for 420 to 520
words wrote 630: so the layout fits, and the calls are the fallback. The
answers are kept in `writing/`, so printing again costs no call;
`--again` writes it anew. The expert writes it in the job folder, under
the temp dir its role allows, and the caller copies it where it is wanted.

#### Outside a session

Outside a session, `lets-code video ...` runs the launch's own
discovery (endpoint, model, vision probe; no thinking probe, no pi) and
hands the result to the helper in the same two variables a session's
children get (and the speech settings as `VIDEO_SPEECH_*`), so there is
one code path. Only flags may stand before `video`, so a prompt that is
the word stays a prompt. The expert runs under the `reviewer` role: bash
and the network on, writes only under the temp dir, where the job folders
are. Its entry in the always-on expert line is `video (video transcripts
and checks)`, the same 36 characters as the old `video-scan (screen
recording checks)`: with it the Termux line was 999 of its 1000
characters, and past that every entry shrinks to its keywords, which is
why the entry is that short. Not measured yet: routing (route-check needs
a live model), readings by a model other than the one above, and an
analysis on a real speech server. Not in this version: a local HTTP
service over the same verbs (`--serve`).

### Fact-checker

The fact-checker checks what an article or a video claims. It is the
method of a session that did it by hand (a news video on an export-control
bill): the claims in a table with a rating each, where the ones it could
not check stayed "unverifiable from here (no web access)". The fact-checker
is a lead whose team is two routed experts, so neither the web nor the
video is new code: the `researcher` checks claims against independent
sources, the `video` expert transcribes the video and reads what it shows
(the bill's number was read from its page on screen). The lead lists the
claims, briefs, rates and writes the report; it searches and samples
nothing itself, because that fills its context and skips their methods.

The claim is the unit: atomic, verbatim with a plain restatement, and
whole (number, unit, scope, date, qualifier), since scope is what is most
often wrong. The ratings are the ones that session needed beyond true and
false: outdated (a headcount from years before, with both values),
misleading (true words, a wrong term: "sanctions" for export controls),
overstated ("seize" for "regulate"), unverifiable, and opinion or
prediction labelled, not rated. One source alone never makes a claim
accurate. Claims go to the researcher in topic groups of three to six,
all at once, at most three runs by default: each researcher run can take
45 minutes, so the lead's timeout is two hours. A second round is only for
claims whose rating turns on a contradiction.

A video, however short, goes to the video expert. The first test of the
method was a 101-second Short checked by hand in a session without the
fact-checker: the transcript came from the platform's auto-captions and
no video expert ran, so what the video showed on screen was never read.
Captions are a shortcut that misses the picture and mishears numbers, so
the lead may download a video's file but takes its claims only from the
video expert's report; when that cannot run, the video's claims are
reported as not checked. The report is written in the brief's
language, English by default, with the claims quoted as made.

By default it also ends as a PDF, opened on the desktop, for whoever
reads the source rather than for the caller: an older reader with no
background included. So that page is in plain words, short sentences, no
claim or source ids, no links and no method in the text; the answer
first (the verdict under the headline), then things to remember, a
table "what was said, and what we found" with the finding in words a
reader knows (correct, out of date, exaggerated, wrong, could not be
checked) coloured by tone, and a paragraph only where a finding needs
explaining. Every detail (the figures, who says so, the dates, the
links) is a numbered footnote, and every footnote carries its link, clickable in the PDF: a reader can open each source, and the print refuses a note without one.

No PDF is opened or handed in unproofed. The fact-checker's team has a
third member, the PDF proofer: a reviewer with `route: false`, so it
costs nothing on the always-on expert line and only its lead starts it.
It runs `video pdf --proof`, a mechanical check with no model:
- the PDF is newer than its JSON;
- the page has a verdict, a table and three to five key points;
- every footnote mark has its note, and every note is cited and has a link;
- no link or id appears in the text;
- no sentence runs over 25 words.

The theme is dark, always: the house layout's near-black page, with no theme option. The measure fails a page whose background is not dark.

It then measures the page in Chrome as printed. It finds blocks that run
past the margin, content that is cut off, boxes with no inner padding,
and blocks that overlap. Only the outermost glitch is named. A word broken across lines is a glitch
too. A measure whose script did not run is itself a problem, so a script
error cannot pass a page. The first
real-browser run found one: a long unbroken word in a table cell pushed
the table past the margin, and cells now wrap.

It also screenshots the printed pages side by side. They are laid out in
CSS columns the size of an A4 content box, so the screen breaks them
where print does, with no PDF rasteriser needed. The proofer looks at
every page and compares the JSON with the standard in method.md and with
report.md. It judges the design's integrity as well: padding, spacing,
alignment, overlaps, clipping, fonts and colours. It returns APPROVE or
REVISE, with the exact fix to the JSON
for each finding. The fact-checker fixes, reprints and proofs again, for
at most three rounds, then opens the PDF and names any finding still
open. It is not a second template: `video pdf
--article FILE.json` prints any page in the article's shape, with a
table and its notes, through the same layout, fit and print check, with
no job and no model call; for such a report the type is never scaled
below the template's, only up.

It is not on Termux. Every routed expert's entry goes into the always-on
line, which keeps its full form only under 1000 characters; on Termux it
was 999 before this one, and past the budget every entry shrinks to its
keywords. On Linux and macOS its entry takes the line from 913 to 989.
The launch skips it there, and its `platform` says so for a user who
copies the file.

## Script layout

The script is one file, built in order: header and logging; probing
(`probe`, `probe_thinking`, `probe_vision`, `suggested_thinking_level`);
the pi config writer (`pi_write_configs`, python3); the one extension's
layout, migration and index (`lc_ext_module`, `lc_migrate_extensions`,
`pi_write_lets_code_extension`); harness gate, pi
install and tool prefetch (`ensure_pi`, `ensure_pi_tools`); onboarding
(`run_setup`); the memory guard (`mem_guard_plan`, `mem_guard_exec`, the
extension source); the git guard (launch logic and extension source); the
agent guard extension source; the
optional features (`pi_write_mandate_extension`,
`pi_write_subagent_extension`, `write_default_agents`,
`pi_write_core_memory_extension`, `pi_write_sessions_extension`,
`pi_write_claudecode_extension`, `claude_code_scan`,
`pi_write_sandbox_extension`, `mcp_import`, `pi_write_rea`, `mandate_init`,
`sessions_cli`);
main.

Portability: bash 3.2 (macOS) has no `pipefail` without a guard, cannot
parse a `case` pattern inside `$(...)`, and `"${array[@]}"` on an empty
array trips `set -u`, so the final `exec` is an if/else.

Windows: the script runs in Git Bash (MSYS2), the bash pi's own bash tool
uses, while pi, node, python and git are native programs. The `windows`
section at the top makes the rest of the script hold there:
- paths are kept in the `C:/Users/x` form (`cygpath -m`), which bash and
  native programs both read. HOME and TMPDIR are set so, and with them
  every path built on them. A path bash itself makes (`$PWD`, `$0`) goes
  through `native_path` before a native program, or a file one reads, gets it.
- `python3` is the real interpreter (the Store stub named python3 is
  passed over), run with UTF-8 and with LF line ends on stdout and in text
  writes (a sitecustomize), so `$(python3 ...)` never ends in `\r`.
- pi is started with MSYS argument conversion off (`/review` reaches pi as
  typed). The extension's index turns it back on for pi's own bash commands.
- a model may write `C:\Users\x\repo` unquoted in a bash command, which
  Git Bash reads as `C:Usersxrepo` (backslashes escape). The git guard and
  the mandate judge such a command both as bash reads it and as written,
  and refuse it if either reading is refused. Git Bash's `/` (Git's own
  directory, with `/c` below it) counts as a root.

The modules share one block of plain-JS helpers, `lc_ts_platform`, which a
writer appends to the module it writes, so each module stays one
self-contained file. The helpers are:
- `lcwBash`: Git Bash, found as pi finds it, never WSL's `bash.exe`.
- `lcwCommand` and `lcwPi`: npm `.cmd` shims run as node plus their script.
- `lcwKillTree`: `taskkill /T` stops a process tree.
- `lcwNative`, `lcwKey` and `lcwUnder`: `/c/x`, `/tmp` and `~` mapped to
  Windows paths, compared without case and with 8.3 short names
  (`C:\Users\RUNNER~1`, as `%TEMP%` may say) expanded (`lcwLong`).
- `lcwTmpDir`: `$TMPDIR` when set (node's `tmpdir()` reads `TEMP` there).
- `lcwRename`: retried while another process holds the file.
- `lcwSocket`: named pipes for sockets.

On Linux and macOS every helper does what the code did before. npm's
`.cmd` and `.ps1` shims are pointed by the postinstall at
`bin/lets-code-windows.js`, which finds Git Bash and runs the script.

## Roadmap

`--harness deepseek` (`@deepseek-ai/dsh`, YAML config) and
`--harness codex` (`@openai/codex`, TOML config with `model_providers`) would
each own a config slice the way the pi adapter does. Both fail loudly today.
