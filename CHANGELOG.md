# Changelog

## Unreleased

- auto-answer (#143): `AUTO_ANSWER=<seconds>` (config, `--auto-answer`,
  `/auto-answer 2m|on|off` in a session) lets a session left alone go on.
  A question the agent's work waits on counts down and then answers
  itself: plan and mode offers go ahead, a finished plan is executed,
  factory checkpoints approve, permission asks are denied. Off by default;
  Esc is still Esc
- subagent view (#142): the live part of a viewed run keeps to the
  screen's height and shows the newest lines. A long message on its way
  no longer froze at its top or redrew the whole screen on every token

## 0.1.2

- a session resumed at launch (`lets-code -c`, `-r`, `--session`,
  `--session-id`) comes back in its own mode, model and thinking level,
  not the launch's: the mode is now written in the session file when it
  changes, and the model and level are read from the session's own
  entries. A flag on the command line wins (`--model`, `--thinking-level`
  or pi's `--thinking`, `--mandate <mode>`, `--orchestration`); the config
  and `LETS_CODE_*` settings do not. A model that is no longer there is
  not forced: the launch's is used, with a note. Without a UI (`-p`), a
  session left in orchestration starts in the launch's mode unless
  `--orchestration` is given. `--thinking-level` with `-c` now applies (it
  was left to the session's). Resuming is documented in
  docs/memory-and-sessions.md
- large tasks go to orchestration, built in stages: a short request that
  asks to build an app, game or system (in stages, from scratch, or with
  several parts named) now counts as large next to a long one; where
  orchestration is there the offer leads with "Orchestrate it in stages
  (recommended)", and `LARGE_TASKS` (`suggest`, `orchestrate`, `off`)
  decides between offering and switching at once; `software-factory` takes
  a stage plan (brief `stages`: a shared contract, stages in dependency
  order, an integration stage last), checks it, and runs one factory run
  per stage, one after another, each on the commits of the ones before,
  with `STAGES.md` keeping the progress and the stages on `pi/stages-<id>`
- the factory's test command is a test runner's: in prose ("Serve with
  `python3 -m http.server 8080`; tests via `node --test`") the test runner
  is taken, never a server, watcher or dev mode, which ran every baseline
  and regression into the 10-minute timeout; a test command that names only
  a server is refused, with why
- stage plans: a plan sent as `ticket` is staged; a stage committed
  unreviewed is marked so and the next stage waits for a decision; a stage
  whose run cannot start can be started again; the plan's branch is not
  moved under a checkout of it; `/factory status|list|resume` know plans;
  `LARGE_TASKS=orchestrate` without a UI switches only on a strong sign,
  with a line on stderr; detection also takes "I want/need …", "can you
  build …?", step by step, parts after a colon and a new game or app of
  its own, and no longer takes "make the tool …" or "end to end tests";
  a plan without a test command (`how_to_run`) is refused; a plan stopped
  after an unreviewed stage says so in `STAGES.md` on its branch; the
  test command in prose is taken from its quoted spans first, the same on
  every platform; more servers and watchers are told from test runners
  (`make serve`, `flask --app x run`, `bundle exec rails s`, `cargo watch`,
  `dotnet watch`, `ptw`, a server under `node_modules/.bin`)
- the context window is discovered from llama.cpp's `llama-server` too
  (#137): its `/v1/models` gives the window as `meta.n_ctx` (the per-slot
  window it allocated, never `meta.n_ctx_train`), so a launch tracks the
  server's `--ctx-size` instead of falling back to 128000; `lets-code setup`
  reads the window the same way; a `CONTEXT` pin larger than the window the
  server lists for the model now gets a one-line warning (the pin still wins)
- watching a subagent's session no longer pauses the main session (#133):
  the run is shown in place whether the main session works or rests, so a
  report that arrives meanwhile (a background run done, a run near its
  limit, a message) starts the orchestrator's turn at once, and the status
  says `main session working`; after a command that needs the run's own
  session opened (`/copy`, `/export`, `/model`, ...), such a report takes
  the TUI back to the main session, the run still shown in place
- a session switch no longer ends pi now and then: the tab title's late
  write (1.5 s after a session starts) used the replaced session's ctx,
  which pi makes throw (`This extension ctx is stale`); it is cancelled when
  the session ends and can no longer throw
- `/reload` while a subagent is shown in place keeps it on screen, and back
  in the main session pi's queued messages and status lines show again
- a session keeps its mode, model and thinking level across session
  switches (#132): opening a subagent's session and coming back, `/resume`,
  `/fork` and `/reload` no longer drop orchestration or plan mode to the
  launch's (with the footer's `mode:` gone), a model picked with `/model` is
  no longer replaced by the launch's, and "Allow for this session" answers
  hold; pi's defaults are not changed
- with `--no-mandate`, `/plan`, `/orchestration` and `/mode` say that modes are
  off and how to get them back, instead of reaching the model as text; the
  model is told it cannot switch mode, after a session said it had turned
  orchestration on when nothing had changed

## 0.1.1

- compaction of the self-hosted model starts at 80 % of its context window
  (`COMPACT_AT`, 50 to 95; Claude is unchanged),
  earlier only where a full reply would not fit after that point; it
  started where the reply budget ran out (about 87 % on a 509k window)
- experts hand back output that builds and runs: their task says to build
  or run what they made and report it, and a run whose last change to a
  runnable file has no command after it gets one more turn to do so
  (`LETS_CODE_HANDBACK_CHECK=0` turns it off)
- parallel runs work together: each run of a `tasks:[...]` / `runs:[...]`
  call learns its siblings and their tasks and is asked to announce what it
  changes and to wait for a sibling's word before integrating its part; the
  message tool gains `to: "siblings"` and `action: "wait"` (it ends early
  when no one is left to answer)
- subagent and expert tasks get 90 minutes by default (was 30; the built-in
  experts no longer pin shorter limits); the limit is `SUBAGENT_TIMEOUT`
  (config, `--subagent-timeout`), `/subagent-timeout` for one session, or a
  call's `timeout`; `action: "extend"` gives a running task more time, and
  the dispatcher is told 10 minutes before a limit whether the run is still
  working; `status` shows each run's time left and last activity

## 0.1.0

The first release. One bash script that points the pi coding agent at the
model on your own hardware:

- discovery at every launch: endpoint, model id, context window, thinking
  (with per-level budgets the server enforces) and vision, probed from the
  server; the output cap reserved in pi's compaction settings so a session
  never overflows
- install and update through npx: `npx @civitas-cerebrum/lets-code setup`
  onboards and installs the command, `npx @civitas-cerebrum/lets-code install`
  installs the command alone (over the `lets-code` on PATH, else
  `~/.local/bin`; `--dir`, `--system`), and `npx
  @civitas-cerebrum/lets-code@latest update` updates the installed command,
  not npx's copy; a launch from npx with no command installed says how to
  keep it
- `lets-code upgrade` is `lets-code update` under the other name; `update
  --snapshot` takes the latest commit on main
- Windows: runs in Git Bash (as pi does) from PowerShell, cmd, Windows
  Terminal or Git Bash, installed with `npm install -g
  --allow-scripts=@civitas-cerebrum/lets-code @civitas-cerebrum/lets-code`;
  every feature but the sandbox (macOS and Linux only), with a lighter
  memory guard; the test suite runs on windows-latest in CI
- guards: memory (off by default; a RAM watcher asks at 85 % use, a headless
  session declines), git (off by default, `/git-guard on`: a `pi/*` branch, refused irreversible
  commands, checkpoints before every tool call), agent (bash timeouts,
  cut-off recovery, test reminders, a loop stop), grounding
- disposable thinking (on by default, `/disposable-thinking off`, `DISPOSABLE_THINKING` in the
  config): only the latest turn's thinking goes back to the model, where pi
  sends all of it; subagents follow the session's switch
- modes and roles (`plan`, `auto`, `ask`, `orchestration`, `yolo`) enforced
  on every tool call, with manifests per user and per project
- asked who it is, it says what lets-code ships (experts and their teams, subagents, working modes,
  workflows, hooks, customisations) and what it changes in how pi works, before the switches
- `/plan` (and `ctrl+alt+p`) without the mandate too; a finished plan asks
  to execute, refine or stay, and executing returns to the previous mode;
  Claude Code hooks see a runtime switch to plan as `permission_mode: plan`.
  A subagent started in plan mode runs read-only (`readonly`, or its own
  role if that writes nothing in the project), with the mandate off too
- with the mandate on, Claude Code hooks now get `permission_mode: "auto"`
  in the default mode (was `"default"`): the mode the mandate announces
- security: untrusted projects' `.pi/agents` and `.pi/mandate.json` were
  loaded, because pi's `isProjectTrusted` method was read as a boolean
- subagents in their own pi sessions, switchable from the footer (which,
  with the thinking level, follows the session on screen: each agent keeps
  its own level), with a 30-minute task budget by default
  (`LETS_CODE_SUBAGENT_TIMEOUT`; a cut task reports its last tool calls), and the
  experts behind one tool: tester (with `ui-tester` and `api-tester`),
  `expert-reviewer`, `design-reviewer`, `acceptance-judge`, `developer`,
  `software-factory`, `researcher`, `reverse-engineer`, `expert-builder`,
  `termux-device`
- teams of experts of your own: the expert builder's `team.md` (when a team
  is worth it, a lead and its specialists, the contract they share, their
  workflows and context budgets, one picture per child, measuring the whole
  team end to end), the `lead` mandate role (the developer's rails plus the
  expert tool, which runs only its team), and `expert-lint` asking each
  expert to name the refs of its own folder only, so specialists can share
  their lead's
- the `video` expert and `lets-code video`: any video analysed on your own
  server (its transcript from a speech-to-text endpoint, `SPEECH_URL`; what
  is seen, read by the vision model; a summary with chapters and key
  points; its script, scene by scene, with the spoken lines placed by their
  times; subtitles as .srt and .vtt; answers to a question; `video pdf`, a
  short news-style article on its subject as a PDF, in English unless
  `--language` names another, that never mentions the video and reports
  any figure the source does not state, laid out on dark A4 pages with the
  margins on every page, blocks kept whole, at most three pages and no
  mostly empty last page, fitted by type scale first), or a screen
  recording scanned (ffmpeg samples it, each distinct frame is read once):
  a timeline, a caption table, findings with timestamps and a verdict; jobs
  you submit and poll
- the `fact-checker` expert: an article's or a video's claims listed with
  their quotes and places, checked by its team (the `researcher` on the
  web, the `video` expert for what is said and shown), and rated with
  their sources (accurate, mostly accurate, outdated, misleading,
  overstated, false, unverifiable; opinions labelled), with an A to F
  verdict; a video always goes to the video expert (never captions); by
  default a plain-language PDF for any reader (the verdict first, a
  "what was said, and what we found" table, details in footnotes), printed
  with `video pdf --article`. Every note carries a clickable link.
  Before the PDF is opened, a team-only PDF proofer (`video pdf --proof`
  measures layout glitches and the dark theme in Chrome; the proofer looks at every printed page for design integrity) checks it against the standard and
  the report, and the fact-checker fixes what it finds, for up to three
  rounds. Not on Termux, whose always-on
  expert line is full
- the software factory: a ticket through plan, build, two reviews, tests,
  a judge and the suite in its own worktree, with checkpoints
- the Claude backend: Claude models on a Claude subscription through a
  local proxy sidecar, usable from another machine with a Claude Code token
- the Claude Code adapter: a project's `.claude/` hooks, commands, skills,
  agents, permission rules, MCP servers and workflows, read at each start
- core memory: per project and global, searched on demand with the
  `memory` tool and `/memories`; it keeps what is significant later
  (decisions, non-obvious facts, preferences, where things live, a goal
  reached or work wrapped up), never the steps on the way. lets-code no
  longer adds an entry for every subagent, expert run or session that ended,
  only for a factory run that ends done; a subagent's `remember` refuses a
  `work` entry (its task is a step of the parent's); the step entries
  lets-code wrote before move to the archive the next time the store is
  opened
- presets for more backends, an OS sandbox, MCP import, a footer with
  tokens, speed and cost, a session tag for proxy logs, `update`
- sessions and messages (#79): a `message` tool, `/sessions`, `lets-code
  sessions` and `lets-code message` for one session on the machine to tell
  another something: by pid, session id or name, `repo` for every session
  in the repository, `parent` and `children` between an orchestrator and
  its subagents; shown after the receiver's current turn, never in the
  middle of it, with delivered / queued / undeliverable back to the sender;
  no unattended turn unless `LETS_CODE_SESSIONS_AUTOTURN=1`. `lets-code
  sessions` and `lets-code message` are now subcommands: a first word of
  `sessions` or `message` no longer passes to pi as a prompt (use
  `lets-code -p "..."` for one)
- runs on pi 1.4.0 (the latest; checked by hand: subagent sessions switch
  from an idle main session, in place while it works, between subagents
  and back); pi 0.85+ still works, as before
- outside runs: agents another extension starts inside a session (a QA
  package's `pi -p` orchestrator and experts) are now the session's outside
  children (lineage through `LETS_CODE_OWNER_PID`; a lets-code launch starts
  a fresh one): listed under it, shown in the subagent view (alt+s,
  `/subagents`) live from their own session files, read-only and in place
  (their files are never opened as a session or written to), stoppable with
  `x`, and in `subagent({action: "status"})` with their pid. Before, such a
  session's view stayed empty while they worked
- Claude Code hooks see lets-code's agents as Claude Code's subagents: a
  subagent's and an outside child's hooks get the main session's
  `session_id` and `transcript_path`, `agent_id` (the run) and `agent_type`;
  SubagentStart / SubagentStop (with `agent_transcript_path`) replace
  SessionStart, Stop and SessionEnd there, and its task is no
  UserPromptSubmit (an outside child used to fire all of those as a second
  main session); the `expert` tool is `Agent` (and `Task`) to matchers
  when it starts one
- Claude Code sessions, machine-wide: `message` (`action: "list"`), `/sessions`
  and `lets-code sessions` list them; `action: "inspect"` shows a session's
  state and latest messages (lets-code's sessions too); a message reaches
  one (`claude:<pid|name>`) through `lets-code claude-hook install`, a hook
  on Claude Code's documented contract (PostToolUse context, a Stop block,
  an asyncRewake watcher for an idle session), with replies through
  `lets-code message`, signed as that Claude Code session. Before, a
  message to a Claude Code session was always undeliverable
- `/extensions`: lets-code's optional extensions in a menu, each turned on
  or off there (or `/extensions <name> on|off`) and kept for later
  sessions; the first is Claude Code messages (`claude-hook`)
- launch: no more `Extension ".../lets-code/index.ts" project_trust error:
  Cannot read properties of undefined (reading 'trusted')` in a project with
  pi resources of its own (a `.pi/settings.json` package). pi 1.0 asks
  extensions to vote on trust (`project_trust` must return `{trusted}`)
  before it decides; the mandate's handler was a reload that returned
  nothing, and ran before trust was known. It is gone: the mandate reloads
  at `session_start`, with the decided trust
- no typing into another session's terminal: a bash command that writes to
  a terminal device (`/dev/ttys*`, `/dev/pts/*`) or injects input (TIOCSTI,
  AppleScript keystrokes), and the write and edit tools on one, are refused
  with a pointer to the `message` tool. A model whose message to a Claude
  Code session was undeliverable wrote it into that session's tty, which put
  the text in the user's input box; it never reached Claude. An
  undeliverable message now says not to reach the session another way
- a message delivered to a Claude Code session also shows the user a line
  there (the hook's `systemMessage`), as Claude Code's own messages do; the
  model gets the whole message as context
- a message that reaches a busy session says so at once (a notice: "...
  (shown when this turn ends)"); it used to appear only when the turn
  ended, so a reply that had been delivered looked lost meanwhile
- about: lets-code introduces itself. A prompt about lets-code or the
  assistant itself ("who are you", "what can you do", "which guards are on",
  "how do I use the git guard") gets the facts of the session as one hidden
  message of that turn: lets-code's version, pi's, the served model and the
  real one behind that name, the server, context, thinking, and every
  feature on or off with how to switch it, built from what the launch
  decided and one table in the script. "What is new in this version?" gets
  what `lets-code update` recorded: the previous and the new version and the
  changes between them (the merged pull requests between two commits for
  `--snapshot`, the changelog's sections for a release; when the list cannot
  be fetched, the two versions and the reason, nothing invented), the last
  five updates kept in `~/.config/lets-code/updates.json`. `/about`,
  `/about new` and `/whats-new` print the same without the model, and
  `lets-code about [--new]` outside a session. `ABOUT=false` or `--no-about`
  turns the prompt-triggered part off
- the banner and the footer name the real model behind a served name
- agent guard, loops: the 3rd identical call with the same result is
  rejected, and similar calls that keep returning exactly the same result
  count together: a note from the 5th, rejected at the 10th
  (`LETS_CODE_NEAR_NUDGE`, `LETS_CODE_NEAR_STOP`)
- tab title: the terminal tab says what the session is about (`◐` while the
  model works, `✦` when it waits, then the session's name or the start of
  its first prompt); on macOS pi is started as `lets-code pi`, so a tab
  reads `<folder> — ✦ <session topic> — lets-code pi` and shows no
  environment variables. `LETS_CODE_TAB_TITLE=0` leaves pi's
- removed before the release: the thinking levels that moved during a
  session. A config or flag that still names one launches at `medium` with
  a note
- docs: the README is the front page; the reference moved to `docs/`, one
  page per topic, and the release notes are in `docs/releases/`
