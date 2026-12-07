# Subagents

Subagents are on by default (`SUBAGENTS=false` turns them off). The model
gets one tool, `subagent`, and lets-code writes four starter agents to
`~/.pi/agent/agents` when it is empty: `scout` (read-only map of the code),
`worker` (makes a change and tests it), `general` (researches open
questions, runs multi-step tasks, answers with the evidence; modelled on
Claude Code's general-purpose agent) and `reviewer`.
An agent is a Markdown file with YAML frontmatter, the same layout pi's own
example and the community packages use:

```markdown
---
name: scout
description: Fast read-only recon; returns the files and key code another agent needs
tools: read, grep, find, ls, bash
role: readonly
---
Investigate quickly and report ...
```

`tools` limits the child's tools, `thinking` sets its level, `role` picks its
mandate role (`readonly` is a built-in without the planning prompt;
`reviewer` also runs tests). The starter `reviewer` agent uses `reviewer`;
one written by an earlier version with `role: readonly` is updated on
launch unless you edited it, and so is an earlier `worker` description.
`general` came later: an install with the earlier starters gets it on
launch unless it has a `general.md` of its own. If you delete it, it stays
deleted (it is listed in `agents/.lets-code-starters`; take the line out
to get it back). Project
agents in `.pi/agents/` or `.agents/agents/` are used once the project is
trusted. Calls: `{agent, task}`, `{tasks: [...]}` for parallel work (at most
2 at a time by default, since one GPU serves every agent;
`LETS_CODE_SUBAGENT_CONCURRENCY` changes it), or `{chain: [...]}` with
`{previous}` carrying the prior output. Each child is a `pi` process through
the same provider and guards, with its own context, and cannot start
children of its own. A child thinks at `medium` unless its agent file sets
`thinking:`; a level switched to in a session does not carry over. Output is
capped at 50 KB per agent.

A task gets 90 minutes. The limit comes from, first to last: the call's
`timeout` (seconds, `0` = no limit), the agent file's `timeout:`, the
session's `/subagent-timeout` (`/subagent-timeout 2h`, `off`, `default`),
and the setting `SUBAGENT_TIMEOUT` (config, `LETS_CODE_SUBAGENT_TIMEOUT` or
`--subagent-timeout`, default 5400). A running task gets more time with
`subagent({action: "extend", run, timeout})`, where `timeout` is the
seconds to add (the `expert` tool has the same `status` and `extend`
actions). The dispatcher is asked to keep an eye on its runs: `status`
shows each run's time left and its last activity, and 10 minutes before a
limit of 5 minutes or more (a fifth of a shorter one) lets-code tells it
whether the run is still working, so a busy run is extended and a stuck one
stopped. A cut task's result names its last tool calls, e.g. `[cut at its
5400s budget — last: bash {"command":"npm test"}; not finished]`, so the
next task can be narrowed to that obstacle instead of re-sent.

Subagent runs never hold up the main session. In the interactive session a
`subagent`, `expert` or `workflow` call returns at once and its runs go on
in the background, so you and the orchestrator keep talking meanwhile.
When they finish, their report arrives as a message: it starts the
orchestrator's next turn if the session is idle, or follows the current
turn if it is busy. The orchestrator can check on them with
`subagent({action: "status"})` (each run's time, turns, what it last said
and its last steps, and which workflow a run belongs to), stop one with
`subagent({action: "stop", run})` (a run id, agent name or workflow name),
or
message one without stopping it (`message({to: <pid>, text})`, see
[Sessions and messages](memory-and-sessions.md#sessions-and-messages)); a subagent's reply to the orchestrator also starts
its next turn. `{..., wait: <seconds>}` on a call waits that long for the
report before going on in the background (`LETS_CODE_SUBAGENT_WAIT` sets
the default, 0). `lets-code -p` and RPC mode still wait for the report, as
nothing would take it later, and so do subagents' own calls.

An agent type can also bring its own environment. These fields are
optional; unknown fields are ignored:

| Field | Meaning |
|---|---|
| `agent_dir` | The child's `PI_CODING_AGENT_DIR`: its own `mcp.json`, skills and settings. Link models, auth and extensions into it to share them (as `~/.pi/agent/rea/agent` does). |
| `skills` | Skill paths passed to the child as `--skill` (`a, b`, `[a, b]` or a `- a` list). |
| `append_prompt` | A file appended to the child's system prompt after the agent's own body. |
| `timeout` | Seconds before a task is stopped (1 to 86400; default `LETS_CODE_SUBAGENT_TIMEOUT`, 1800; a large value is in effect none). |
| `requires` | A path that must exist, otherwise the agent is hidden: not listed, not callable. |
| `requires_env` | An environment variable that must be set (and not `0`), otherwise hidden. |

Paths are relative to `~/.pi/agent`, or absolute under it (or under the
project, for a trusted project's agent); a file that points anywhere else,
or has a bad `timeout`, is ignored. A missing `agent_dir`, skill or
`append_prompt` hides the agent like `requires` does. The
`reverse-engineer` agent lets-code writes is the example (its file also
carries the fields that make it an expert, see
[Experts](experts.md#experts)):

```markdown
---
name: reverse-engineer
description: Reverse engineers binaries, apps, APKs, firmware, websites
agent_dir: rea/agent
skills: rea/runtime/node_modules/rea-agents/skills/reverse-engineer-anything
append_prompt: rea/prompt.md
timeout: 3600
requires: rea/runtime/node_modules/rea-agents/package.json
---
```

## Subagent sessions

Every subagent and expert run is a real pi
session of its own, and you can switch the TUI into it. The footer lists
the sessions: `◂ main` (the main session) first, then the runs, running
first, then finished ones, newest first; each row shows a status mark (`●`
running, `✓` done, `✗` failed or timed out, `■` stopped), the agent, the
task (wide terminals), the elapsed time and the tokens, and `▸` marks the
session that is open. As in Claude Code, <kbd>↓</kbd> on the input's last
line (or in an empty input) moves into the list; <kbd>Alt</kbd>+<kbd>S</kbd>
or `/subagents` does too. While the list has the keys its selected row is
drawn in the theme's accent colour, as pi's own lists draw theirs (the
rows keep their own marks) and its last line shows the keys: <kbd>↑</kbd>/<kbd>↓</kbd>
select, <kbd>Enter</kbd> switches to the selected session the way `/resume`
does (so pi draws it like any session), <kbd>x</kbd> twice stops a running
child (the others in the call go on), <kbd>↑</kbd> above the first row,
<kbd>Esc</kbd> or any typed character give the keys back to the input (the
character is typed there). Otherwise the list is dim and says `↓ or alt+s:
switch session`. <kbd>↓</kbd> stays the input's own on any other line, while
pi's history is browsed and while its autocomplete is open. The list keeps
its height when it gets or gives back the keys, so nothing moves. In a
subagent's session the list is always there (it is the way back:
<kbd>↓</kbd> to `◂ main`, <kbd>Enter</kbd>); in the main session it shows
when `/subagents toggle` put it there, or while it has the keys.
`/subagents back`, `/subagents 2` or `/subagents scout` switch directly.

In a subagent's session the status line says whose it is, for example
`subagent scout · running`. The session works like the main one, through
the child's own process (each child is a pi in RPC mode, with the agent's
tools, role, instructions and model), and pi's keys work on its messages
as on the main session's (<kbd>Ctrl</kbd>+<kbd>T</kbd> thinking blocks,
<kbd>Ctrl</kbd>+<kbd>O</kbd> tool output, and the rest):

- **Typing while it works** steers it, as <kbd>Enter</kbd> does while the
  main session streams: the message waits under the chat (`Steering: …`)
  and goes in after the current tool calls. <kbd>Alt</kbd>+<kbd>Enter</kbd> queues a follow-up
  instead, and <kbd>Alt</kbd>+<kbd>Up</kbd> brings what is queued back to the
  editor, as in the main session.
- **Typing while it rests** (done, stopped, or after a restart) starts its
  next turn. A child that has rested `LETS_CODE_SUBAGENT_IDLE_S` seconds
  (300) has exited; its process starts again on the same session file with
  the agent's settings, so it never runs with the main session's tools or
  role.
- <kbd>Esc</kbd> aborts its turn, as in the main session; the process stays,
  so you can go on.
- `!` and `!!` run in the child's process and land in its session; pi
  shows the output as for any `!` command.
- **The footer and the thinking level are the child's.** The footer's
  tokens, cost, context use, speed, model and thinking level are those of
  the child's own session, named after it; `/metrics` switches the size as
  anywhere. Each agent keeps its own thinking level: one picked in a
  child's session (<kbd>Shift</kbd>+<kbd>Tab</kbd>, `/thinking`) is the
  child's, the main session keeps its own (and back there it is as you left
  it), and it is not remembered as the level the next launch starts at.
- **Slash commands** work as in the main session. Those that concern the
  conversation act on the child: `/model` and the thinking level
  (<kbd>Shift</kbd>+<kbd>Tab</kbd>, `/thinking`) are passed on to it,
  `/compact` compacts its session (pi also says its own compaction of the
  copy it shows was cancelled), `/name` names its session; `/copy`,
  `/export`, `/share` and `/session` read its session as it is now (the
  view is caught up first). `/new` starts a new main session and `/resume`
  lists the main sessions, as from the main session; `/fork` and `/clone`
  say to go back first (they would fork the copy). The rest (`/subagents`
  and its subcommands, `/metrics`, `/experts`, `/settings`, `/model`'s
  picker, `/hotkeys`, `/reload`, ...) behave exactly as in the main
  session. A `/mode` or `/plan` there sets the main session's mode: a
  subagent's role is fixed by its agent file.
- A dialog the child's guards open (the mandate asking before a command)
  appears here with the agent's name in front.
- When a turn you started in a child ends, its reply is added to the main
  session as a short message (`scout (a subagent the user went on with in
  its own session) replied: …`), so the model there knows; it does not
  start a turn.

### Watching a subagent never pauses the main session

pi runs one session at a time: a real switch would stop the main session's
turn while it works, and while it rests nothing could start its next one.
So a subagent's session is shown in place: its messages, drawn as pi draws
them, where the main chat is, while the main session stays loaded behind
it. Its turn goes on unseen and lands in its own session, and a report
that arrives while you watch (a background run finishing, a run near its
limit, a message to the session) starts its next turn there and then: the
orchestrator reads it and goes on, and you need not go back first. The
status line says `main session working` while it does; back, its chat is
as the turns left it. Shown that way, typing,
<kbd>Esc</kbd>, `!`, <kbd>Shift</kbd>+<kbd>Tab</kbd>, <kbd>Ctrl</kbd>+<kbd>P</kbd>,
`/thinking <level>` and `/compact` act on the child, and <kbd>Esc</kbd> never
reaches the main session; the commands that read or change the open
session itself (`/model`, `/copy`, `/export`, `/tree`, `/fork`, ...) wait,
with a note, until the main session's turn has ended, then run in the
child's own session, which pi opens for them (a real switch). Should a
report that starts a turn arrive while that session is open, the TUI goes
back to the main session, the subagent still on screen in place, and the
report starts its turn (once pi's input has the keys: a picker or dialog
open there keeps them until it closes). Switching between subagents, or
back, never stops a child either: each runs in its own process.

Children go when the main session ends (quit, `/new`, `/resume` of another
session), when their run is pruned, or after resting as above.

How live a running child's session is: as live as the main session. The
message on its way (thinking, text, tool calls token by token, a tool's
output as it streams) is drawn above the input as pi draws a streaming
message, with the same components, plus a line with the child's clock and
tokens; each message the child completes (its replies, tool results, your
prompts and steers) is then added to the chat in place, as pi adds one.
The session is never reloaded while you are in it, so nothing jumps or
scrolls back. Opening or leaving a child's session redraws the chat area
in place; only the real switch above is a session switch like `/resume`:
pi redraws the screen then, and shows its own footer for a moment while
it loads the session.

A call that is still waiting (with `wait:`, or in a session without the
TUI) does not stop its children when a real switch leaves the main
session: it goes on in the background (the tool call shows `Still running
in the background ...` and the turn ends), and once the runs are done their
report is sent to the main session as a message that continues it. A plain stop (<kbd>Esc</kbd>) during that wait still
stops them; once a call is in the background, <kbd>Esc</kbd> stops the
main session's turn only (`/subagents stop` stops a run).

`/subagents toggle` shows the list in the main session's footer too
(condensed on narrow terminals), and is remembered for the next launch
like `/metrics`. While a run is going and the footer list is off, the status
says `2 subagents running · alt+s or /subagents to switch`. None of this
costs context: nothing in it reaches the model (the requests of the main
session and of its children are the same byte for byte).

Agents another extension starts inside the session are in the list too.
A pi package such as a QA tool that runs its orchestrator and experts as
`pi -p` processes of its own (not through the `subagent` tool) used to be
invisible here: lets-code now knows each such process as an *outside
child* of the session it was started in (it inherits the session's
`LETS_CODE_OWNER_PID` and runs headless; the experts an orchestrator starts
nest under it), and the main session lists it as a run with its name
(`--name`), task, tool calls and tokens, read live from its own session
file. It is shown in place and read-only: what you type there, <kbd>Esc</kbd>
and the model and thinking keys get a notice instead of reaching it (its
tool is the one talking to it), and its session file is never opened as a
session or written to. `x` in the list (or `/subagents stop <name>`) ends
its process, and `subagent({action: "status"})` reports it with its pid.
It needs sessions on (the default).

`LETS_CODE_SUBAGENT_KEY` picks another key (pi's key syntax, e.g.
`ctrl+alt+w`), and `none` turns the key off. Each run is kept in
`~/.pi/agent/lets-code-runs/<session id>/`: its session file
(`<run>.pi.jsonl`, outside pi's session store, so not in `/resume`'s list),
the copy the TUI opens (`<run>.view.jsonl`), the agent's instructions
(`<run>.prompt.md`, for a restart) and a transcript (`<run>.json`, what the live part and the lists draw
from, with tool output cut to its first and last few thousand characters),
both mode 0600, so a finished run reopens after `/reload`, a restart with
`-c`, or `/resume`. The newest 30 runs of a session
(`LETS_CODE_SUBAGENT_KEEP_RUNS`) and the newest 20 sessions stay on disk.
