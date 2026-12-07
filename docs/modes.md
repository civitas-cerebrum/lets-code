# Modes and mandates

With `MANDATE=true` every session runs under a **role**: a scope that says
which tools, paths, kinds of bash command, MCP servers and agents are
allowed, asked about or denied. The five built-in roles are the modes (more,
such as `readonly`, `reviewer` and `developer`, are for subagents):

| Mode | What changes |
|---|---|
| `auto` | Nothing. Guards as always, no prompts. The default. |
| `ask` | `sudo`, recursive deletes, package installs, `curl \| sh` and writes outside the project are confirmed first: allow once, allow for the session, or deny. |
| `plan` | Edit and write are off, bash is read-only, and the model is told to end with a numbered `Plan:`. Where orchestration is there (the experts on), the plan is written for it: each step a self-contained task for one expert, small enough for a fresh context, with who does it and how it is reviewed. When the plan is ready, you choose: execute it with orchestration (the first choice where it is there: the session switches to `orchestration` and hands the steps out; leaving goes back to the mode plan was entered from), execute it here (back to the mode you came from), refine it (edit it and send it back), or stay. The plan is kept in the session either way. Leaving plan mode by hand offers to execute it too. |
| `orchestration` | The software factory's mode (it was called `orchestrator`; the old name is still taken). The session plans with you and orchestrates: it reads the code, agrees the ticket and its acceptance criteria with you, and hands every change to experts: code goes through `software-factory` however small, `general` does setup chores, `researcher` open questions; the `worker` subagent is off. It never tests or verifies a delivery itself, not even by reading the diff: a factory run comes reviewed (its reviewers, tester and acceptance judge), anything else goes to `expert-reviewer` (and `design-reviewer` for structure), and it acts on the verdict. It decides the factory's checkpoints (criteria, plan, fix rounds, the commit on the run's branch) and asks you only for significant design decisions. Edit and write are off, bash is read-only (tests are the experts' job too) and MCP is denied. A blocked run is retried, or sharpened into a new ticket, never patched by hand; merging or pushing a run's branch is yours. |
| `yolo` | The mandate steps aside (the git and memory guards stay unless launched without them). |

Switch with `/mode` (a menu of the modes there are, each with a line on
what it does, the current one marked), `/mode <name>`, `/plan`,
`/orchestration`, `alt+m` (cycle) or `ctrl+alt+p`.

The model can ask too, with its `mode` tool: you see the switch it wants
and why, and confirm or decline. It asks to enter plan mode first when a
task looks medium or large (several files or steps, a feature, a refactor,
a migration) or is risky or unclear; to leave plan mode once you have
approved the changes (to `orchestration` to carry out a plan, `auto` for a
change of a few lines); and to enter `orchestration` for large or long
work, where experts and subagents do the work and the session's context
stays small. A refused
call points it there as well. It never gets `yolo` (that one is yours to
pick), and a subagent has no `mode` tool. `LETS_CODE_MODE_SWITCH=auto`
lets it switch without asking for one launch; you still see a notice with
each switch and its reason.
### Large tasks

A request that looks large gets orchestration. Large is a long request
(about 1400 characters, or 8 list lines), or a short one that asks to build
something large: a verb of building (build, create, design, implement, set
up, "I want", "I need", "can you build ...?") with an app, game, system,
service or the like close after it, and one more sign: built in stages,
step by step, piece by piece or from scratch; three or more parts named
("with a score board, levels and a settings panel", or after a colon); or
a new thing that is large by nature ("build a snake game", "write a pacman
clone"). A question, a fix, a typo, "make the tool ..." (a change to what
is there) or "end to end tests" is not large. No model call decides it.
Where orchestration is there (the experts on, not `--no-mandate`) you are
offered, at the start of such a request:

```text
This request looks medium or large (a long spec, many rules, or an app or system to build).
> Orchestrate it in stages (recommended)
  Plan it first, then carry it out by orchestration
  Go ahead in auto mode
```

Orchestration builds it in stages (see [Software factory](experts.md#stages)).
`LARGE_TASKS` (config, or `LETS_CODE_LARGE_TASKS`) decides what happens:
`suggest` (the default) offers the choice above; `orchestrate` switches to
orchestration at once, with a notice; `off` offers nothing and holds
nothing back. Without a UI (`-p`, a script) `orchestrate` switches only on
a strong sign, a long spec or building in stages, and says so on stderr: a
guess there would start factory runs no one sees. Orchestration entered
this way (the offer or the switch) is told to send the work as a stage
plan, not one ticket, unless it really is one unit. Without orchestration the offer is plan
first or go ahead, as before. Without a UI and with `suggest`, the first
write of a large request is held back once, as before. The model is told
the same in its prompt: a large task goes to orchestration (plan mode first
when the approach is unclear), a medium one to plan mode, a small one
straight ahead.

Starting or resuming a software factory run (`/factory`, or the
`software-factory` expert) switches the session into `orchestration` and keeps
it there until you leave it with `/orchestration` (back to the mode you came
from) or `/mode`. That works with `MANDATE=false` too: wherever the experts
are on, the orchestration mode is there, dormant until a run or
`/orchestration` starts it (`--no-mandate` turns it off). Plan mode is there
with `MANDATE=false` as well: `/plan` and `ctrl+alt+p` enter it, leaving it
returns to the unrestricted session (`--no-mandate` turns it off). There
`/mode` lists `yolo` (the unrestricted session), `auto` (the built-in
rails, taken up for the session) and the dormant modes; the model may ask
for `auto`, never `yolo`. A subagent never
inherits orchestration: a child that would gets the default mode. You
talk to the main session only, so a subagent never asks you to approve
anything: under `ask` (or a Claude Code `ask` rule) what would be asked
about is refused, and the subagent reports that instead. A denied
call costs the model one line under 200 characters; allowed calls cost
nothing. Denials are logged to `~/.pi/agent/lets-code-mandate.log`.

Roles are JSON. `~/.pi/agent/mandate.json` has full authority (add roles,
change defaults); a project's `.pi/mandate.json` may only tighten, and is
read only once the project is trusted. `lets-code mandate init [--global]`
writes a starter. A role can set `tools`, `read` and `write` scopes,
`external` (allow / ask / deny for paths outside them), `bash` decisions per
command group (`readonly`, `git-write`, `build`, `package-install`,
`privileged`, `destructive`, `network-exec`, or your own regex `groups`),
`mcp` (a decision or a server list), `dispatch` (which agents it may start),
`network` on or off and `sandbox` overrides for the sandbox, a `prompt`
section, and extra `protected` paths. `.git`, `.env`, keys and certificates
are protected in every mode but `yolo`.

`reviewer`, the role of the starter `reviewer` agent and of the acceptance
judge, runs tests and commands but writes only under the temp dir (no edit
or write tool, redirects and `sed -i` elsewhere refused), and refuses git
writes (`checkout`, `stash`, `commit`, ...), package installs, recursive
deletes, `sudo` and remote shells. A role of the same name in your
`~/.pi/agent/mandate.json` is merged over it like any built-in: the fields
you set win, the others stay as built in (to change it completely, set
each field, or give your role another name). A project's `.pi/mandate.json`
may only tighten it.

`developer`, the role of the `developer` expert, has the file tools but
writes only inside its working folder and the temp dir (no prompt: a path
outside is refused), runs tests and builds, and refuses git writes (the
caller commits), package installs, recursive deletes, `sudo` and remote
shells.
