# Guards and the sandbox

Four guards act on every tool call: agent, grounding, git and memory. The grounding guard has no settings
beyond its switch; it is described in [What you get](features.md).

## Agent guard

A pi extension (part of lets-code's, `~/.pi/agent/extensions/lets-code/agent-guard.ts`) with
rules for failure modes measured in sessions against a local thinking
model. Apart from a short working-method section in the system prompt
it adds nothing unless a rule acts. It never ends a session on its own:
the wrap-up is advice, and the firm stop is opt-in.

- **Bash timeout.** Calls without a timeout get `LETS_CODE_BASH_TIMEOUT`
  (300 s; `0` or `off`: none); a timeout the model passes is kept. The
  prompt section names the default so the model passes a longer one for
  builds, test suites and installs, and a call stopped by the default gets
  a one-line hint to rerun it with a larger `timeout`.
- **Cut-off replies.** A reply cut off by the output limit before any tool
  call is continued with a note to act, up to 3 times in a row.
- **Test reminder.** After 3 source edits with no test run in between, the
  model is told to run its tests, up to 5 times per prompt.
- **Verification.** If pi tries to finish with edits no executed command
  has seen, or right after a failed check, it gets one continuation asking
  for a real run, up to 2 times per prompt. Edits to documentation and text
  files (`.md`, `.rst`, `.txt`, `.csv` and the like) do not count; config
  such as `package.json` or CI YAML does. A failed check is a failing test
  run, or a failure marker printed by a test run or by a command that
  exited non-zero; the word FAIL in the output of a command that succeeded
  is not one.
- **Edit and write calls only.** The two rules above count edits made
  with the `edit` and `write` tools, not files changed through bash: a
  scratch file cannot be told from source there, nor the model's own check
  from a test run.
- **Loops.** The same tool call returning the same result as its last run,
  with no file changed in between, is a loop: the 2nd such result gets a
  note (`LETS_CODE_LOOP_NUDGE`, 2), the next try is blocked
  (`LETS_CODE_LOOP_STOP`, 2), and after 3 blocked calls in a row the run
  is stopped (a subagent then ends and reports). `0` turns a step off.
  Similar calls that return exactly the same result count together, later:
  a note from the 5th (`LETS_CODE_NEAR_NUDGE`, 5) and the 10th try blocked
  (`LETS_CODE_NEAR_STOP`, 9), as when a tool is called 20 times with only
  `wait` changed and answers with its usage text each time. Other calls in between do not break a
  loop, unless one may have changed a file: an edit or write, or a bash
  call that is not read-only (read-only: `grep`, `rg`, `cat`, `ls`,
  `sed` without `-i`, `head`, `tail`, `wc`, `find` without
  `-delete`/`-exec`, `git log|status|diff|show|branch`, `echo` and the
  like, with no output redirected into a file). Images are compared by
  their data, a count lapses once the last identical result is more than
  20 results back, and a compaction or a new prompt clears the counts.
- **Wrap-up.** Once the model's own tests have passed for
  `LETS_CODE_WRAP_TURNS` turns (6) and 2 minutes, or `LETS_CODE_WRAP_MINUTES`
  minutes (5), it is advised once to finish with a summary if every
  requirement is covered by a test it has run, and otherwise to test what
  is missing, once per prompt. `LETS_CODE_WRAP_TURNS=0` turns the note off.
- **Firm stop** (`LETS_CODE_FIRM_STOP=1`, off by default). If pi keeps
  calling tools for 6 turns or 4 minutes after the wrap-up note, with its
  tests passing and no file (source or test) edited since, it is told once
  to stop and summarise.

Test results are read from the usual runners (unittest, pytest, "N passed,
M failed" summaries) and from runs of a test file that print no summary:
exit 0 plus "pass" is green, an `AssertionError` is red.

`LETS_CODE_AGENT_GUARD_LOG=<file>` writes one JSON line per guard action.
`tests/agent-guard.test.mjs` drives the extension with a fake pi.

## Git guard

Small models make the mistakes a reviewer would catch: a wrong
`reset --hard`, an edit that guts a file, a stray `rm`. So:

- **Writes happen on a `pi/*` branch.** Launching switches nothing: a
  session that only reads leaves the repo on its branch. A hook reads
  `.git/HEAD` before each edit, write and bash call; the first one that
  writes to a repo off a `pi/*` branch first switches it to a fresh
  `pi/<timestamp>` (uncommitted changes come along). While a merge or
  rebase is in progress (or with `LETS_CODE_GIT_GUARD_LAZY=0`) no branch
  is made: only inspection, `--continue`/`--abort` and a switch to a
  `pi/*` branch are allowed.
- **Irreversible commands are refused on every branch:** force pushes,
  `branch -D`, `reset --hard`, `checkout <path>`, `clean -f`, `stash drop`,
  writes into `.git`, `rm` of the repo or `.git`, and their aliases and
  abbreviations. The hook parses bash like a shell (quotes, `&&`, `$(…)`,
  heredocs, `sh -c`, `cd`, `git -C`), so it cannot be tricked by spelling.
- **Checkpoints.** Before and after each tool call the working tree is
  snapshotted under `refs/pi-checkpoints/<branch>/<stamp>` through a
  private index. HEAD, index and branches are untouched; nothing is pushed.

```bash
git for-each-ref refs/pi-checkpoints/                            # list
git diff refs/pi-checkpoints/pi/x/20261005-231502.117            # what changed since
git restore --source=refs/pi-checkpoints/pi/x/20261005-231502.117 -- src/a.c
```

The guard costs no tokens: the model only sees a one-line reason when a
call is blocked. Merging the `pi/*` branch back is yours. Outside a git
repo the guard is off. `LETS_CODE_GIT_CHECKPOINTS=0` turns checkpoints off.

## Memory guard (Linux)

A test with an unbounded search can take all RAM and freeze the machine
that serves the model. On a small one it is over in seconds: on an 8 GB
Raspberry Pi, two `python3` runs of `10 ** 10 ** 10` reached 1.5 GB each,
the box thrashed, and its hardware watchdog reset it. Two parts:

**RAM watcher** (on; `MEM_WATCH=false` turns it off). Every second it reads
the machine's used RAM. At 85 % it asks whether to turn the memory guard on
(a dialog; the answer holds for the session) and tells the agent memory is
tight. A headless session (`-p`, JSON or RPC mode) has no one to ask and
declines: the guard stays off and the agent is told not to ask for it
(`MEM_GUARD=true` or `--mem-guard` turns it on there). Once per crossing:
again only after use drops below 75 %. It kills nothing.

**Memory guard** (off; `MEM_GUARD=true`, `--mem-guard`, or `/memguard on`
in a session). It only acts on processes this session started, never on pi,
its node, Claude Code or tmux:

| Rule | Action |
|---|---|
| more than 80 % of RAM used, and a process over 40 % of RAM | that process is killed |
| a process left behind by a pi of this session that has exited | SIGTERM, SIGKILL 10 s later |

Below 80 % nothing is killed, however big; 40 % (3.2 GB on 8 GB) leaves room
for any ordinary build or test suite. Sizes are read from `/proc`, so this
holds where systemd gives the user no memory controller.

Left behind ("abandoned"): every pi marks what it starts with
`LETS_CODE_PI_MARK=<its pid>:<start time>`, and the session's first pi adds
`LETS_CODE_RUN`. A process with this session's `LETS_CODE_RUN` whose
`LETS_CODE_PI_MARK` names a pi that has exited (a subagent that quit, say) is
ended. Without the markers, from another session, or while its pi still runs
(a server the agent started in the background on purpose), it is left alone.

The session that started a killed process is told through its
[inbox](memory-and-sessions.md#sessions-and-messages), right after the command that died:

```
[lets-code memory guard] stopped `python3 tests/test_calc.py` (pid 4242) at 3400 MB:
over 40 % of this machine's RAM (3277 MB of 8.0 GiB) while 91 % of it was in use. ...
If a command ended with "Killed", exit 137 or output cut short, this is why; ...
Don't run it again as it is: bound the input or the test ...
```

The same command killed again within 5 minutes is not told twice. Kills,
watcher notices and `/memguard` toggles go to
`~/.pi/agent/lets-code-memory-guard.log` (JSON lines;
`LETS_CODE_MEM_GUARD_LOG` moves it). With sessions off, the note comes with
the next tool result instead.

The guard is a pi
extension (part of lets-code's, `~/.pi/agent/extensions/lets-code/memory-guard.ts`) and is inert in
sessions not started by lets-code. It defers to a machine-wide
[memguard](https://github.com/civitas-cerebrum/memguard) daemon when one runs.

## Sandbox

With `SANDBOX=true` the model's bash commands and your own `!` commands run
inside `@anthropic-ai/sandbox-runtime`: bubblewrap plus a filtering proxy
on Linux (install `bubblewrap` and `socat`), Seatbelt on macOS. lets-code
installs the runtime next to it (`~/.pi/agent/extensions/lets-code/sandbox/`) on first use. Defaults: writes
allowed in the project, `/tmp` and a few caches; `~/.ssh`, `~/.aws`,
`~/.gnupg`, the lets-code config and pi's auth files unreadable; network
limited to package registries and GitHub. Configure in
`~/.pi/agent/extensions/sandbox.json` and `.pi/sandbox.json` (the same files
as pi's sandbox example), or per mode through a role's `network` and
`sandbox` keys. `/sandbox` shows what is in effect. Without the runtime or
its system packages, bash runs as before and the launch line says so.
