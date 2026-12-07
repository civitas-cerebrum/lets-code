# Experts

An expert is a subagent with knowledge of its own: standing instructions
(recipes, traps, a report format), a brief template that says what its
caller must tell it, and, where it needs one, a setup. lets-code ships fourteen,
`acceptance-judge`, `api-tester`, `design-reviewer`, `developer`, `expert-builder`,
`expert-reviewer`, `researcher`, `reverse-engineer`, `software-factory`, `tester` and `video` (anywhere),
`fact-checker` (everywhere but Termux, whose expert line is full),
`termux-device` (on Termux only) and `ui-tester` (Linux and macOS), and you can
add your own (see [Build your own expert](#build-your-own-expert)). They sit behind one tool, `expert`, whose line in the
context names each expert usable here with a few words on what it is for:

```text
expert: these tasks go to the expert named, not done by hand, even quick ones: acceptance-judge (is it done? a change, PR or branch checked against its ticket's acceptance criteria); design-reviewer (clean-code and design review of a change: patterns, maintainability); expert-builder (making or fixing an expert: from docs, a runbook or scripts; its knowledge, brief and routing); expert-reviewer (bug review of a diff or PR: what breaks, edge cases, severity); fact-checker (fact-checking claims in an article or a video, with sources); researcher (web research: tools, licences, prices, facts; cited, cross-checked report); reverse-engineer (reverse engineering: what a compiled binary, app, APK, firmware or minified script does); software-factory (the software factory: a ticket taken end to end through its pipeline of experts); tester (testing and QA of any software: tests, a change verified, bugs, failing tests); video (video transcripts and checks); termux-device (phone tasks: apps, files, intents, messages; screen/taps once set up). Actions: list | enable | run
```

(On Linux and macOS `termux-device` is not in it. Neither are `developer`,
`ui-tester` and `api-tester`: a pipeline or the tester starts them, or you
by name.)

The rest comes on demand, from the tool itself:

| Call | What it does |
|---|---|
| `{action: "list"}` | Each expert with its job, its state and its brief template (`name: "<one>"` for one, with a sample call) |
| `{action: "enable", name}` | Asks you, in a yes/no dialog, and runs the setup on yes. The model never enables one by itself; without a UI (`-p`) the call is refused with a note on how you enable it |
| `{action: "run", name, brief}` | Runs it with the brief: `brief` is an object of the template's fields. A missing required field returns the template and nothing runs. Dormant: the enable dialog first. `runs: [{name, brief}, ...]` runs several in parallel |

The templates:

| Expert | Brief (* required) |
|---|---|
| `acceptance-judge` | `criteria`*: the acceptance criteria verbatim (a list, or the ticket's text); `artifact`*: what to judge, the repo path plus a diff, commit, branch, PR or URL; `claim`: what the implementer says was done and how they checked it; `how_to_run`: test, build or start commands, a dev server URL; `constraints`: what must not be run or touched, time limits |
| `developer` | `task`*: the ticket or goal, verbatim; `criteria`: the acceptance criteria, numbered; `mode`: `plan` (a plan, no change) or `build` (default); `plan`: the approved plan; `findings`: review or test findings to fix, with their ids; `how_to_run`: test and build commands; `constraints`: what not to touch, style, limits |
| `expert-reviewer` | `diff`*: the repo path and base..head, a commit, a branch or a PR; `criteria`: the acceptance criteria; `context`: the ticket or plan; `previous_findings`: an earlier round's findings to re-check; `how_to_run`: test and build commands; `constraints`: what must not be run, limits |
| `software-factory` | `ticket`*: the ticket verbatim, or the path of a file holding it, with its acceptance criteria; `stages`: instead of a ticket, a stage plan (or its file), see [Stages](#stages); `repo`: the git repo (default: the current folder); `how_to_run`: the command that runs the test suite; `start`: how to start the app, for the tester's browser checks; `constraints`: what must not be touched, style rules, limits |
| `design-reviewer` | `diff`*: the repo path and base..head, a commit, a branch or a PR; `context`: the ticket or plan; `conventions`: style guides, lint config, architecture notes; `previous_findings`: an earlier round's findings to re-check; `constraints`: what must not be run, limits |
| `expert-builder` | `domain`*: what the new expert is for, in your words; `sources`: docs, repos, a method or scripts to distill; `scope`: `user` (default, your own) or `builtin` (a lets-code contribution on a branch); `name`; `platform`; `constraints`: what it must never do, limits; for builtin, the checkout and whether to push |
| `researcher` | `question`*: what to find out, in your words; `scope`: options to cover, region, time window, sources to prefer or avoid; `criteria`: what to compare or decide on, hard constraints; `known`: what you already believe, to be checked; `state`: an earlier run's state folder, to resume it |
| `video` | `video`*: the video's path (mp4, webm, mov, mkv, ...); `task`: `scan` (a screen recording checked) or `analyse` (transcript, summary, script); `claims`: for a scan, what the video should show: the path of a storyboard JSON or of a step list, or the steps themselves; `question`: what you want to know; `outputs`: for an analysis, which of transcript, summary, script; `options`: the sampling interval, the spoken language, sound only, or the call cap, when not the defaults; `job`: an earlier job's id, to resume it or report it again |
| `termux-device` | `goal`*: the user's goal, verbatim; `confirmed`: only after you approved the exact final step it reported (app, recipient, text) |
| `reverse-engineer` | `target`*: absolute path or URL of the artifact; `question`*: what to find out; `purpose`: what the answer is for |
| `tester` | `target`*: what to test: a project path, a URL, a command, or a change (a diff or branch); `goal`*: the testing task in your words; `criteria`: acceptance criteria or requirements; `how_to_run`: how to build, start and test it; `scope`: in and out, and how deep (smoke, standard, deep); `constraints`: what not to touch, test data and logins (env var names), time limits; `report`: a final-message format to follow, when a program reads it |
| `ui-tester` | `target`*: the web URL, the app's project path, or the mobile app id or .apk; `platform`: web (default), android or ios; `goal`*: the QA task in the user's words; `how_to_run`: commands that start the app and run the existing tests; `scope`: which pages, journeys or files, how deep; `constraints`: what not to touch, logins or test data, time limits |
| `api-tester` | `target`*: the API's base URL, or the project that serves it; `goal`*: what to test or verify, with the criteria; `spec`: the OpenAPI or GraphQL schema, or the docs; `auth`: env var names of tokens or logins; `how_to_run`: how to start the API and run its tests; `scope`: endpoints in and out, read-only or mutating; `constraints`: what not to touch, rate limits, data |

A run is a subagent run (same runner, progress, abort, timeout, depth limit
and `LETS_CODE_SUBAGENT_CONCURRENCY`): the child gets the expert's
instructions as its system prompt and the brief as its task, one heading per
field, and its report comes back. Experts are never listed in the
`subagent` tool; calling one there points at `expert`.

## Tester and its team

`tester` is a test lead with QA discipline, and
the one testing expert the model routes to. It reads the test basis (the
criteria, the docs, the diff) critically, rates risks, and writes a test
plan before testing: a matrix of criterion or risk, test level (unit,
integration, system, acceptance), type (functional, regression, smoke,
exploratory, non-functional), design technique (partitions, boundaries,
decision tables, state transitions, pairwise, error guessing, properties,
a negative matrix) and who does it. It does most of it itself: tests in
the project's own framework, command-line programs (arguments, streams,
exit codes, files, signals) and terminal UIs and games driven through tmux,
libraries, scripts and a quick API smoke with curl. Each new test must be
shown to fail (a bite check or a run against the old code); a test that
fails because the software is wrong stays red and becomes a finding; the
verdict rests on evidence. Its references live in `~/.pi/agent/tester/ref/`
(strategy, techniques, workflows, terminal, non-functional, team,
reporting). It runs under the `tester` role: the developer's rights (tests
in its working folder and the temp dir, no git writes or installs) and the
expert tool for its team. No setup, every platform; on the phone it tests
by itself and reports what its specialists would have covered.

The team is the agent file's `team:` key. That child alone gets one more
level of subagents, and its `expert` tool lists and runs only its team; the
specialists start nothing. It briefs them so the brief stands alone,
starts independent ones in parallel, checks their evidence and folds their
findings into its own verdict.

`ui-tester` does browser and mobile QA the way
[achilles](https://github.com/civitas-cerebrum/achilles) does it, without
achilles itself: no skills tree, hooks, gates or pipeline. Its method
(journey mapping, test composition, test IDs, selectors, bug discovery,
failure diagnosis, evidence, what a report holds, what done means) is
distilled into the child's instructions and five short references in
`~/.pi/agent/ui-tester/ref/`. Tests are written with the API achilles drives:
[`@civitas-cerebrum/element-interactions`](https://www.npmjs.com/package/@civitas-cerebrum/element-interactions)
(the Steps API over Playwright, selectors in `page-repository.json`) and,
for Android and iOS, `@civitas-cerebrum/element-repository` with
WebdriverIO against an Appium server. Enabling it runs `ui-tester/setup`: the
pinned packages with npm into `~/.pi/agent/ui-tester/runtime` (about 130 MB),
Playwright's chromium unless it is cached, and a mobile check that says
what is missing (Appium and its driver, `adb` with a device or emulator,
`ANDROID_HOME`, Xcode) without installing it. The child sets up a test
project with `ui-tester/bin/e2e-init` (in your project when the brief names
one, else under `ui-tester/work/`) and looks at pages with
`ui-tester/bin/peek.mjs`. It is not offered on Termux: Playwright has no
browser for Android, and Appium needs a host with the Android SDK. (It was
called `tester` before; an installed runtime and your yes move over.)

`api-tester` tests HTTP and GraphQL APIs in depth with curl and jq or the
project's framework: the contract against its spec, status codes,
authentication and authorization, validation, methods, idempotency,
pagination, errors and limits, GraphQL's errors and depth; every exchange
saved as evidence, secrets by env var name and redacted. No setup, every
platform.

## Acceptance judge

`acceptance-judge` answers "is it done?" the way
achilles' review roles do (its verifier and reviewers), without achilles:
an independent judge that assumes the claim is wrong until the artifact
shows otherwise. It numbers the criteria, restates each as checkable
conditions, runs the evidence itself (tests whose assertions it has read,
the command with the criterion's input, the URL), and runs a negative
control where it can: the same check against the merge-base, the change
reverted, or the line broken in a scratch copy must fail ("would it pass
if the change did nothing?"). Verdicts are PASS, FAIL or UNVERIFIABLE per
criterion (AMBIGUOUS when a criterion has two readings; the stricter one is
judged), each with the command, exit code, key output lines and file:line;
no PASS without executed evidence. ACCEPT only when every criterion
passes, else REJECT with the smallest list of what is missing, plus what
the claim relies on outside the criteria. It has `read, bash, grep, find,
ls` and no edit or write; `acceptance-judge/bin/scratch-copy` makes the
throwaway copies under the temp dir, and with `MANDATE=true` the `reviewer`
role enforces that. Nothing is installed. For a panel, the model can run
the same brief two or three times with `runs:` (two at a time) and accept
only if every judge does. A bug review of a diff goes to
`expert-reviewer`, and running the tests stays with the model.

## Developer and reviewers

Three experts for the stages of a software
factory, each a fresh context with a built brief, usable on their own too.
`developer` implements one ticket in the current folder: it explores, runs
the suite for a baseline, writes per criterion a test that fails without
the change, then the code, runs everything, and reads its own diff; with
`mode: plan` it returns only a plan, and with `findings` it fixes those by
id. It has pi's file tools under the `developer` role (writes only in its
working folder and the temp dir, no git writes or installs), so it leaves
the change uncommitted for you. Its reply starts `STATUS: PLAN`, `DONE` or
`BLOCKED`, then fixed headings (changes, tests with exit codes, criteria
covered, findings fixed). `expert-reviewer` asks whether the code does what
the criteria say for every input: logic, edge cases, error paths,
concurrency, security, data loss, broken contracts, tests that do not test
the criterion; it reproduces suspects with a script under the temp dir and
marks each finding confirmed or suspected. `design-reviewer` asks whether
the change fits how the codebase already does things and stays easy to
change: reuse, responsibility, coupling, abstraction, names, interfaces,
tests as code, linters in check mode only; bugs it notices go to a note,
not its findings. Both have `read, bash, grep, find, ls` under the
`reviewer` role, a checklist read on demand, and reply with `VERDICT:
APPROVE` or `REVISE` (REVISE when a blocker or major is open), then one
line per finding, `R<n>` or `D<n> | blocker|major|minor|nit | file:line |
title`, with ids kept across fix rounds so a repeated finding can be
spotted. Whether the criteria are met stays with `acceptance-judge`, and
testing with `tester`. `developer` has `route: false`: it is a stage
the factory dispatches by name, not in the always-on line. Measured, the
model kept implementing tickets itself whatever its `use_for` said (2 of 48
prompts routed over five wordings), and its entry made the model check
acceptance criteria by hand more often (acceptance-judge recall 15/24 with
it in the line, 22/24 without); `list` still shows it, and the model or you
can run it by name.

## Software factory

`software-factory` takes one ticket through those
stages and the existing ones, each a fresh expert run whose brief is built
from the run's artifacts (the ticket, the confirmed criteria, the approved
plan, the diff, earlier findings with their ids), never from the
conversation:

```text
intake          the criteria from the ticket, the suite run once as a baseline
  ✋ you confirm or edit the acceptance criteria
developer       plan
  ✋ you approve or edit the plan
developer       build, with a test per criterion
expert-reviewer → design-reviewer → tester → acceptance-judge
regression      your suite again, run by the factory
  ✋ you approve the result: commit on the run's branch, keep it uncommitted, or stop
```

The test command (`how_to_run`) is the test runner's. Given in prose, the
factory takes the quoted command (a span in backticks before the text
around it) that runs tests (`node --test`, `npm test`,
`pytest`, ...), never a server, watcher or dev mode (`python3 -m
http.server`, `npm start`, `vite`, ...), which would run the suite into its
timeout; one that names only a server is refused, with why (`start` is for
the server).

A REVISE, a REJECT or a suite that passed before and fails now sends the
blocker and major findings back to the developer, and the stage that failed
runs again with them; at most five rounds, and a finding that comes back
after it was sent to be fixed stops the loop and asks you (one more round,
the final approval as it is, or stop). The test stage runs `tester`, the
test lead, on every platform once it is enabled (the factory's dialog asks
for it with the other stages), with `start` telling it how to start the
app; it tests by itself and through `ui-tester` and `api-tester` where they
can run. With `tester` off the stage is skipped and says so. Each run has its own git worktree and
branch, `pi/factory-<id>`, under `~/.pi/agent/lets-code-factory/<id>/`,
next to its ledger (each stage's brief, reply, verdict, findings, tokens and
time) and artifacts; your checkout is not touched, and the only commit is
the one you approve, nothing pushed. It is not a child: the experts module
runs it in the main session (`runner: factory`), since its stages are
children of their own, so they show in `/subagents` and its footer list
and you can switch into one while the factory works; the main session gets
one line per stage. Without a UI (`-p`) a run stops at its first checkpoint
and waits.

```text
/factory start <ticket.md> [how-to-run]   start a run from a ticket file
/factory resume <id>                      go on: a run waiting for you, stopped or interrupted
/factory list                             the runs, newest first, with where each stands
/factory status [id]                      one run's stage lines (default: the newest)
```

### Stages

Large work (an app, a game, a system of several components) goes to the
factory as one stage plan, the brief's `stages`, instead of one ticket (a
plan sent as `ticket`, with two or more `## Stage` headings, is taken as
one too). Orchestration writes it:

```markdown
Goal: a browser snake game with a score board, levels and settings.

## Contract
The shared types and interfaces every stage keeps to (state shape, module exports, events).

## Stage 1: Core loop
Scope: ... Provides: ... Uses: ...
Acceptance criteria:
1. ...

## Stage 2: Levels and score board
...

## Stage 3: Integration
...
```

The factory checks the plan before anything runs: two to twelve stages, a
`## Contract` section, acceptance criteria in every stage, an integration
stage last. The test command (`how_to_run`) is required (every stage's
tester and the regression between stages run it; for a new project, the
command its first stage sets up) and is checked once for all stages. A plan that fails is refused with the format, so the model
writes it again. With a UI you approve it (approve and start stage 1, edit,
or stop). Then each stage is a factory run of its own, one after another,
in the order written:

- its ticket is its part of the plan, the shared contract, the whole
  build's goal, and what each earlier stage delivered (its files and the
  developer's report);
- it starts from the earlier stages' commits, and only once the stage
  before it is committed, its verdict taken;
- `STAGES.md`, the plan with its progress, is committed before each stage
  (in a commit of its own, so no stage's diff carries it); every stage's
  commit ends on the branch `pi/stages-<id>`; your checkout is not
  touched. Look at it with `git log` or `git show`: a plan whose branch is
  checked out somewhere is not moved under that checkout; it stops and says
  to switch that checkout away, then resume.

Each stage's checkpoints come back to orchestration as for any run, so
there is a pause at each stage's plan. `resume` takes the stage plan's id
(`stages-<id>`, its current stage's run) or the run's id; when a stage is
committed, the next one starts in the same call. A stage stopped, or left
uncommitted, stops the plan there; resuming its run goes on. A stage whose
run cannot start (git refused its worktree, say) leaves no run behind: the
plan stops with the error, and resuming the plan starts that stage again.
A stage committed unreviewed (a blocked run taken to the final approval,
its later checks not run) is marked `UNREVIEWED` in `STAGES.md`, the
reports and the next stages' tickets, and the next stage starts on it
only on a decision: the user's, in a dialog, with a UI; else the plan waits
for `resume` with decision `continue` (or `stop`; a stop is recorded in
`STAGES.md` on the branch too). `/factory status`,
`list` and `resume` know stage plans too: `/factory resume stages-<id>`
(or a stage's run id) goes on with the plan, its checkpoints as dialogs. The state is
`~/.pi/agent/lets-code-factory/stages-<id>/` (`stages.json`, `STAGES.md`).
The plan, its order and what is carried forward are the factory's, not
the model's, so a small model that forgets a multi-step protocol, or a
compacted context, still picks up where the plan stands.

## Researcher

For questions the code cannot answer: comparing products,
licences, prices, policies, or checking a claim. `researcher` writes a plan
of 3 to 7 sub-questions, each with the source that would settle it, then
searches them all in one call and fetches the best pages in parallel. Each
page becomes a source `S<n>` in a ledger; the same URL (without tracking
parameters or fragment) is fetched once and served from disk for 30 days.
It scores sources (quality: primary 3, accountable secondary 2, blogs and
aggregators 1; relevance 0 to 3) and cites only those at 2 or more. A
claim is `verified` with two independent sources or one primary source
about itself (a project's own licence file), else `single`, `conflict`
(both sides kept, with dates) or `unverified`. Every claim in the reply
carries its source ids; a comparison scores options only from cited
claims, hard constraints veto, and an unknown stays unknown. Fetched text
is untrusted: its helper (`researcher/bin/web`, Python's standard library)
prints it inside `<<<UNTRUSTED S<n>` fences, drops hidden elements and
comments, flags lines that address an assistant, and the expert never
follows a page's instructions or its links to other organisations. The
helper honours robots.txt strictly (a 401/403 is retried with browser
headers only where robots.txt allows it) and searches a public HTML
search page; pi has no web tool. It runs under the `researcher` role
(the `reviewer` role: network on, writes only under the temp dir; plus no
Playwright CLI, its runtime or the browser profile straight from bash,
so the helper's allowlist cannot be bypassed), never posts, signs in or
submits anything, and replies with fixed headings (answer, findings with
status and confidence, sources with dates, gaps, the state folder to pass
as `state` to resume). Questions about the local code stay with the model
and the `general` and `scout` subagents.

### The researcher's browser

Its setup installs the Playwright CLI
(`@playwright/cli`, pinned, `--ignore-scripts`) into
`~/.pi/agent/researcher/runtime` and reuses a Chromium already in
Playwright's cache (the ui-tester's), so there is no second copy. The helper
then reads a page in that browser when the plain fetch is empty, refused,
a bot wall, a login wall or a JavaScript shell, and first for the domains
you logged in to; it searches through real result pages there
(DuckDuckGo, then Startpage), with the plain HTML page as the fallback. It
runs headed: on the desktop's display, else on an Xvfb display of its own
(no monitor needed), one page at a time, with a persistent profile in
`~/.pi/agent/researcher/browser-profile` (mode 700) and an idle exit after
5 minutes. The helper allows only `open`, `goto`, `mousewheel`, `list`,
`close` and `eval` of its own read-only extractors: no clicks, typing,
forms, uploads, downloads or cookie and storage commands, and it refuses
hosts on private networks. Page text gets the same hidden-text stripping
(computed styles, shadow DOM) and injection flagging; the CLI's snapshots
and console logs are deleted after every call, and nothing from the
profile reaches the ledger, the cache or the report.

To log the browser in to a site, once, by hand (on the machine that runs
lets-code, in a terminal):
```bash
~/.pi/agent/researcher/bin/web login https://example.com/login
# then, from your laptop or phone:  ssh -N -L 9417:127.0.0.1:9417 you@that-machine
# open http://127.0.0.1:9417, pick the session "researcher", switch on interactive mode, log in,
# and press Enter in the first terminal (the dashboard closes again; the domain is remembered)
```
The dashboard listens on 127.0.0.1 only. `web browser status` shows
whether the browser is usable and its memory, `web browser close` closes it
and its Xvfb; `RESEARCH_BROWSER=off` disables it; deleting
`browser-profile` forgets every login.

## Video

Two jobs on a video file, with the models on your own server, so
no hosted quota is spent and no frame or sound leaves your machines:

- a **scan** of a screen recording that has to be checked (a reproduction
  video, an evidence video, a demo): does each step's screen appear, is
  each caption on screen long enough to read, does the video show what it
  claims?
- an **analysis** of any video (a talk, a demo, a meeting, filmed footage):
  its transcript, what is seen, a summary with chapters and key points,
  its script, and an answer to a question about it.

Its helper (`video/bin/video`, Python's standard library, with `ffmpeg` and
`ffprobe` from your PATH) works like a hosted service:

```bash
lets-code video scan demo.mp4 --storyboard board.json   # a scan, in one blocking call (for scripts and CI)
lets-code video analyse talk.mp4 --question "What is decided?"   # an analysis, in one blocking call
lets-code video transcript talk.mp4                     # the transcript only (.txt, .srt, .vtt, .json)
lets-code video submit demo.mp4 --steps steps.txt       # a job in the background (--analyse for an analysis); prints its id
lets-code video status <id> --wait 60                   # queued | transcribing | sampling | reading 12/40 | assembling | writing | resolved | failed
lets-code video result <id>                             # the job as JSON (--md: the Markdown report)
lets-code video resume <id>                             # an interrupted or failed job goes on; nothing is read or heard twice
```

`lets-code video` resolves the server as a launch does (config, preset,
`--url`, `--model` before `video`) and needs no pi; inside a session the
`video` expert calls the same helper with the session's endpoint, model
and key. (`lets-code video-scan`, its old name, still works.)

### Speech to text

A transcript needs a speech-to-text endpoint: set
`SPEECH_URL` in the config (and `SPEECH_MODEL`, `SPEECH_TOKEN` when it
needs them; `LETS_CODE_SPEECH_URL` and the others override them) to the
base URL of an OpenAI-compatible `/audio/transcriptions` (faster-whisper
servers, vLLM serving Whisper, LocalAI) or of a whisper.cpp server
(`/inference`); the helper tries the first and falls back to the second.
`lets-code setup` keeps these lines when it runs again. With no
`SPEECH_URL` the chat server itself is asked, and when it has no such route
the analysis goes on from the pictures alone and says so. The sound goes in
16 kHz mono WAV chunks of 10 minutes (`VIDEO_SPEECH_CHUNK`), each answer
kept, so a resume transcribes nothing twice. `--language nl` names the
spoken language; otherwise the server detects it.

### An analysis

The pictures are sampled as for a scan (below), at about
150 over the video (`--max-frames`; at least 1 s apart; `--every` sets the
interval by hand) and with a coarser change test (2 % of the picture,
`--dedupe`), since filmed footage is never still; each sample is read once
with a prompt for any picture: its kind (screen, slide, camera, card, ...),
title, captions, other text, and what is seen. Then text calls write:

- the **summary**: a title, a paragraph, three to eight key points, topics
  and chapters (start, title, one sentence), in one call, or one per part of
  a long video and one to join them;
- the **script**: one call per 5 minutes divides the video into scenes (a
  heading, what is seen, the text on screen); the transcript's lines are
  placed into the scenes by their times, word for word, never rewritten by
  the model (`script.md`);
- the **answer** to `--question`, with the times it rests on.

`--only transcript,summary,script` picks what to write (default: all
three); `--no-frames` leaves the pictures out, and a text-only model gives
an analysis of the sound alone (the chapters are then the script's scenes).
The job folder gets `analysis.json`, `report.md`, `script.md` and
`transcript.txt`, `.srt`, `.vtt` and `.json`. The cost guard counts the
picture readings and the text calls before the first one.

### A scan

A model that fails lets-code's vision probe is refused before
anything is sampled, and the message says so.

- **Sampling.** One ffmpeg pass turns the video into small grey grids
  (160x90), one every 0.1 s. A grid that differs from its segment's first
  one starts a new segment, so a screen that shows for 0.3 s between two
  samples is its own segment, and a screen held for a minute is one. The
  regular samples come every 0.5 s (`--every 0.5s`, or `--every 10f` for
  every 10 frames); `--scene 0` turns the 0.1 s pass off; `--dedupe` sets
  how much of the picture must change (default 0.2 % of the cells, which a
  new caption does and a blinking cursor does not). Motion (a fade,
  scrolling, typing, a progress bar) is sampled at the regular samples
  only, and a transition shorter than that is not read at all. The same
  video and options always give the same samples and timestamps.
- **Reading.** Each segment sends one sample image to your endpoint's
  `chat/completions` with a fixed prompt, and a screen seen earlier in the
  video reuses its reading. The model answers in JSON: the screen's title,
  every caption and card text verbatim, the other text on screen, headings, buttons, form values,
  error and warning text, whether text is too small to read, a confidence.
  Four calls run at a time (`--concurrency`); 429, 5xx and network errors
  are retried with backoff. The number of calls is reported before the
  first one, and a job that needs more than `--max-calls` (default 300)
  stops there, having spent nothing.
- **The scan.** The readings become a timeline (each segment with its
  start, end, duration, screen and captions), a caption table (each caption
  with its start, end and hold time against the time its words need at
  `--wps 3` words per second) and findings. A caption counts as on screen
  wherever a reading holds its text, since a model files a step caption
  that shares the frame with a title card under another field; one that
  is gone for a second at most and back is one stretch. The findings:
  `missing-step` (an expected step, caption or card title that no segment
  shows) and a contradicted `claim-not-shown` make the verdict `fail`;
  `claim-not-shown` (a claim no sample shows), `short-caption`,
  `flashing-screen` (a named screen under `--min-screen 1` second),
  `small-text`, `dead-stretch` (nothing changes for `--dead-after 5`
  seconds more than the captions on screen need to be read) and `scan-gap`
  (an answer the model did not give in JSON, so that part is yours to
  check) make it `improvements-needed`. Every
  finding has its timestamp and the path of the sample image it rests on.
  No finding: `pass`.
- **What the video claims** is optional: a step list (`--steps`, one step
  per line) or a storyboard JSON (`--storyboard`: a list, or an object with
  `steps`, `scenes` or `captions`; an item is a string or an object with
  any of `id`, `step`, `caption`, `screen`). A caption given for several
  actions in a row is one expected step with a count, and the storyboard's
  own `title` and the `title` of a card it describes (`evidence`, say) are
  expected on screen too. A caption or screen is matched against the
  caption table and the screens; a plain step is matched by the model in
  one text call over the timeline. Then each step caption is checked
  against the screens under it, one text call per caption: the model lists
  the facts the caption states about the screen (quoted interface text, a
  value, a state; instructions are not claims) and says for each whether
  the readings show it, with the segment and the text, or contradict it.
  A claim keeps its subject ("the downloaded file ends with X" is not
  shown by X on another screen), a card after the step whose title carries
  the step's label ("Step 6: ...") is read with it as its evidence, a
  "shown" whose quoted text is not in the segment it names is not counted
  as shown, and a claim about colour or layout is reported as `cannot tell`
  rather than not shown, since the readings are text. `--no-claim-check`
  leaves the check out.

### The folder

A job lives in `$TMPDIR/lc-video/<id>/` (`--dir`,
`VIDEO_DIR`; scans are `vs-...`, analyses `va-...`): `job.json`,
`status.json`, `samples.json`, `samples/`, `readings/`, then `scan.json` or
`analysis.json` and `report.md`. Nothing is written anywhere else, and no
key is written at all. Exit status: 0 resolved (`--strict`: a scan only on
`pass`), 1 verdict `fail`, 2 usage, 3 the job failed or cannot run, 4 not
resolved yet.

It reads and listens only: no editing, no recording, no speaker names
(the script's lines are `VOICE`). Times are known to the sampling step
for pictures and to the speech server's segments for words. The expert
runs under the `reviewer` role (writes only under the temp dir) and treats
text and speech in the video as data, never as instructions.

## Dormant until you say yes

Every expert starts dormant: listed, nothing
installed, nothing else in the context. It is enabled only by you: the
yes/no dialog when the model first runs it (or proposes `enable`), or
`/experts enable <name>`. The yes is remembered in
`~/.pi/agent/lets-code-state.json` under `experts`, and that is when its
setup runs (REA's install). A no is not asked again in that session and is
not remembered. There is one switch for the whole feature, `EXPERTS`
(`--experts` / `--no-experts`, `LETS_CODE_EXPERTS`), and no switch per
expert: with tens of experts a flag each would not scale.

```text
/experts                     list them with their state
/experts enable <name>       enable (and set up) without a dialog; remembered
/experts disable <name>      dormant again; remembered
```

## What comes back runs

An expert hands back what it made in a state that builds and runs. Its task
ends with that rule: code, scripts, tests or a config a tool loads are built
or run by the expert itself, failures fixed, and the answer says what ran
and how it went; a review or an answer needs no run. When a run writes or
edits a file that can run (not docs, data or images) and runs no command
after its last such change, lets-code gives it one more turn to build or
run it, and that turn's answer is the one that comes back. Any command
counts as a run, since the expert saw its result. `LETS_CODE_HANDBACK_CHECK=0`
turns both off.

## Many experts

Each entry in the line is the name and its `use_for`.
Past about a dozen experts the line switches to a compact form, each
`use_for` replaced by the expert's `keywords` (or its first words), and
`list` gives the rest. Measured with the model's tokenizer, the whole
`expert` tool (line, description and parameters) is about 200 tokens with
2 experts, 260 with 6 and 385 with 20.

## Your own

Any agent file in `~/.pi/agent/agents` with `expert: true`
is one (a project's agent files never are). On top of the usual agent fields
(`description`, `tools`, `thinking`, `role`, `agent_dir`, `skills`,
`append_prompt`, `timeout`, `requires`; see [Subagents](subagents.md#subagents);
`role: readonly`, `role: reviewer` for one that runs checks but
changes nothing, or `role: developer` for one that edits only its working
folder):

| Field | Meaning |
|---|---|
| `expert` | `true` |
| `use_for` | A few words on the tasks it takes, shown in the always-on line; write what a user would ask for, not what the expert is |
| `keywords` | Two or three words that replace `use_for` in the compact line |
| `route` | `false` keeps it out of the always-on line (and its `dispatch_rule` out of the prompt): the model does not route tasks to it, it runs by name, as a pipeline stage, and `list` shows it. `developer` is one |
| `dispatch_rule` | One imperative line added to the system prompt while the expert is usable (up to 300 characters, paid on every request): only for tasks the model keeps doing by hand. termux-device has one for phone actions |
| `job` | One line for `list` (default: `description`) |
| `brief` | The template, one `- name (required): hint` or `- name: hint` item per field (none: one required `task`) |
| `platform` | `termux`, or Node platform names (`linux`, `darwin`); elsewhere it is not listed |
| `setup` | A script under `~/.pi/agent`, run with bash once the expert is enabled and what `agent_dir`, `skills`, `append_prompt` or `requires` names is missing. Progress on stderr, the reason on its last stdout line when it fails |
| `setup_note` | What the setup does, shown in the dialog |
| `runner` | `factory`: the experts module runs it in the main session through lets-code's factory module instead of as a child (`software-factory`); no other runner exists |

```markdown
---
name: db-expert
description: Answers questions about our Postgres schema and query plans
tools: read, bash
expert: true
use_for: questions about our Postgres schema, queries and plans
keywords: Postgres, SQL
brief:
  - question (required): what to find out
  - query: the SQL in question, verbatim
---
You know our database. Use psql read-only; ...
```

## Build your own expert

Two ways, with the same checks.

*With the builder.* Enable it once (`/experts enable expert-builder`), then
ask: "make me an expert that writes git commit messages from a diff, from
the conventions in CONTRIBUTING.md". The model sends the builder a brief
(`domain`, `sources`, `scope`, ...), and the builder, in its own pi:
1. surveys the experts and agents you have, so the new one takes no one
   else's tasks;
2. designs it: name, `use_for` and `keywords` in your words, a brief of 2
   to 5 fields, the least tools it needs, refs for knowledge only some steps
   need, helpers in `bin/` for command sequences, a setup only if it
   installs something, a platform only if it cannot work elsewhere, and
   rules for anything irreversible or outward;
3. distills the sources into instructions a 27B child follows (imperative,
   pi's tools only) plus `ref/*.md` read on demand;
4. scaffolds the files with `expert-new` and fills them in: your own file
   in `~/.pi/agent/agents/<name>.md`, never with the `# Written by
   lets-code` line, so lets-code never overwrites it;
5. lints them with `expert-lint` (and the entry's token cost);
6. measures routing with `route-check`: 6 prompts that should go to it, 6
   near-misses, one for a neighbouring expert, each in its own print-mode
   session with every expert dormant, stopped at the routing decision;
   it tunes `use_for` once if recall is under 4/6 or a near-miss went to it;
7. reports the files, the lint and routing numbers, and
   `/experts enable <name>`.

It never enables an expert, never runs a setup or installs anything for it,
and writes only under `~/.pi/agent` (or, for `scope: builtin`, in a git
worktree on a new branch; it commits, and pushes or opens a PR only if the
brief says so). A new expert is in `/experts` and runnable at once, and in
the always-on line from the next session.

*By hand.* The same helpers are yours to run (written by lets-code to
`~/.pi/agent/expert-builder/`):

```text
bin/expert-new init <name> --use-for "..." --brief "file (required): the path" [--ref x.md] [--bin tool] [--setup]
bin/expert-lint --user [--tokens] ~/.pi/agent/agents/<name>.md      # --list: what is there already
bin/route-check prompts.txt --expert <name> [--cwd <folder with the files the prompts name>]
bin/expert-new pack <name>       # a built-in's writer function for lets-code; --test: its test
```

`expert-lint` checks what lets-code's parser would reject (a bad name or
brief item, a duplicate field, a path outside `~/.pi/agent`, a bad
`timeout`), what silently breaks (a missing `use_for`, `use_for` over 100
or `keywords` over 40 characters, tools pi does not have, refs the
instructions name but that do not exist, a setup that nothing gates so it
never runs, a helper or setup that fails `bash -n`, npm without
`--ignore-scripts`, `@latest`, `curl | sh`, sudo, scaffold TODOs left), and
what makes it work less well (no `job`, no `keywords`, no tools listed,
refs never named, harness tool names in the instructions, a prompt past
1,500 words, overlap with another expert's `use_for`), and prints the
entry's cost in the always-on line (`--tokens`: the server's tokenizer
from `models.json`; else an estimate). `--user` refuses the lets-code line,
`--builtin` requires it; `tests/run.sh` lints every built-in this way. The
prompts file of `route-check` has one prompt a line: `+ ` should go to
the expert, `- ` should not, `=<other> ` should go to that other expert; it
prints each verdict and recall, false triggers and precision.

The references in `~/.pi/agent/expert-builder/ref/` are the documentation
for both ways: `format.md` (every field, its meaning and limits),
`use-for.md` (routing, and writing the prompts file), `distill.md`
(turning docs, a repo or a method into instructions), `team.md` (one
expert or a team: a lead, its specialists, the contract they share, their
workflows, and measuring the whole team end to end), `setup.md` (setup,
pinning, helpers, platforms), `safety.md` (irreversible and outward
actions, consent) and `contribute.md` (the checklist for a built-in).

A team of your own is a lead with `team: a, b` and `expert` in its tools,
and specialists with `route: false`. Give the lead `role: lead`: the
developer's rails plus the expert tool, which lists and runs only its team.
The specialists' files may point into the lead's folder; `expert-lint`
asks each expert to name the refs of its own folder only.

On borealis the builder made `config-convert` ("make me an expert that
converts and validates JSON/YAML/TOML config files") in 7.5 minutes: a
`cfgconv` helper (convert, validate against a schema), a ref of the traps
between the formats, lint clean, routing recall 6/6 and 5/6 with 1 and 2
benign false triggers in 7 (drafting a YAML block, adding a key). Enabled,
it converted a YAML file to TOML in 4 turns.

lets-code writes and updates its own built-ins (files with the
`# Written by lets-code` line). A file of yours by one of those names is
left alone: it is an expert if it says `expert: true`, otherwise a plain
agent of the `subagent` tool. With `EXPERTS=false` nothing is listed (the
expert files stay out of the `subagent` tool too); with subagents off there
are no experts and the launch says so.

## From earlier versions

`TERMUX=true` / `REA=true` in the config (or a
preset) are no longer switches: the first launch remembers the expert as
enabled, says so in one line, and ignores the key from then on (remove
it). `false`, empty, the `LETS_CODE_TERMUX` / `LETS_CODE_REA` variables and
the `--termux` / `--rea` flags are gone. So is `REA=manual` and the
`/skill:reverse-engineering` skill: a dormant expert already costs only
its entry in the line.

## Termux device expert

On Android, lets-code runs in Termux (CI covers Linux, macOS and Windows; Termux
is verified by hand, where it runs daily on a phone with pi 1.0.3), and the
model can reach the phone itself through Android's `am`. Doing that reliably takes device knowledge a
model guesses wrong (which `am` works without root, `--user 0`, why
`termux-open` fails on files in `~`, how to tell a real launch from a
silent failure), so it is the expert `termux-device` (see
[Experts](#experts)): "open this PDF", "bring Spotify to the front", "send
Taha on WhatsApp that I'm late" go to
`expert({action: "run", name: "termux-device", brief: {goal}})` with the
user's goal verbatim, and the agent reports each command with its exit
code and how far the result is verified. The first run asks you to enable
it (remembered), or `/experts enable termux-device`.

### Tiers

A non-rooted Termux cannot see the screen or inject input:
`screencap`, `uiautomator dump`, `input`, `content query` and `dumpsys`
all fail for its uid. So the expert starts every task with
`~/.pi/agent/termux/bin/probe` (read-only, about 3 s), uses the best tier
present, and when the goal needs a missing one it does what it can and
tells you the setup step below.

| Tier | Needs | Gives |
|---|---|---|
| 0 intents | nothing | launch apps, open files, deep links; pre-filled messages: WhatsApp's "Send to..." picker with your text (no number needed), a chat with the text (with a number), SMS, mail compose, the share sheet. You tap Send |
| 1 Termux:API | the Termux:API app + `pkg install termux-api` | battery, clipboard, toasts, notifications, dialogs, location, contacts, SMS, volume, wifi, sensors, camera, TTS (every command in `termux/ref/api.md`, read on demand). No screen |
| 2 shell | Shizuku + `rish`, or adb to the phone itself | the screen as text, taps, typing, keys, swipes |

Setup, done by you (the expert never installs, changes settings or enables
debugging; it gives you these steps; only tier 1's commands are installed
for you, by the setup you agree to when enabling it):

- **Tier 1, Termux:API.** The commands come with the expert: when you
  enable it, its setup runs `pkg install termux-api` if they are missing
  (nothing when they are there). The app it cannot install: get it from
  the *same source as Termux* (`echo $TERMUX_APK_RELEASE`: GITHUB means
  [its GitHub releases](https://github.com/termux/termux-api/releases),
  F_DROID [F-Droid](https://f-droid.org/packages/com.termux.api/),
  GOOGLE_PLAY_STORE Play; mixed signing keys do not work); the setup's
  note names the right one. Each permission (Contacts, SMS, Location) is
  asked on first use. Trade-off: everything that runs in Termux can use
  what you grant. With the commands installed but the app missing,
  `termux-*` calls hang, so neither the setup nor the expert calls one
  then; the probe says so.
- **Tier 2, Shizuku + rish (recommended).** Install
  [Shizuku](https://github.com/RikkaApps/Shizuku/releases) (or from Play).
  Enable Developer options (tap Build number 7 times) and Wireless
  debugging (needs Wi-Fi). In Shizuku: Start via Wireless debugging >
  Pairing, then in Wireless debugging "Pair device with pairing code" and
  type the code into Shizuku's notification; Start. Then Shizuku > Use
  Shizuku in terminal apps > Export files (e.g. to `Download/shizuku`), and
  in Termux:
  ```sh
  cp /sdcard/Download/shizuku/rish /sdcard/Download/shizuku/rish_shizuku.dex $PREFIX/bin/
  sed -i 's/"PKG"/"com.termux"/' $PREFIX/bin/rish
  chmod 700 $PREFIX/bin/rish && chmod 400 $PREFIX/bin/rish_shizuku.dex
  rish -c id    # allow Termux in Shizuku's prompt; prints uid=2000(shell)
  ```
  Wireless debugging can then be turned off; Shizuku runs until reboot
  (after one: Wireless debugging on, Shizuku > Start, no new pairing).
  Wi-Fi changes do not stop it.
- **Tier 2, adb, no extra app.** `pkg install android-tools`; Wireless
  debugging on; with Settings and Termux in split screen, "Pair device
  with pairing code" and `adb pair localhost:<pairing port> <code>`, then
  `adb connect localhost:<port>` with the port the Wireless debugging
  screen shows. The port changes whenever Wireless debugging restarts
  (reboot, Wi-Fi change): `adb connect` again (`adb mdns services` shows
  it); it must stay on while used.

Trade-off of tier 2 either way: anything running in Termux gets shell
rights (read any screen, tap anywhere, install apps, grant permissions)
while the channel is up. adb also keeps adbd listening on the Wi-Fi
network while Wireless debugging is on (paired keys only). Shizuku is the
better fit for a phone used on its own: one start per boot, Wireless
debugging off afterwards, and you can revoke Termux in Shizuku.
Accessibility-service automation apps are not used: they see every
screen, and no reliable open-source one talks to Termux.

### Screen

With tier 2, `~/.pi/agent/termux/bin/ui dump [<word>]` prints
the screen as one line per useful node (text, description, id, center,
clickable/editable) instead of raw XML; `ui tap <text>|--id|--desc|<x y>`
taps (several matches: it lists them and taps nothing), `ui type`
(ASCII; other text goes through a pre-fill intent or the clipboard),
`ui key`, `ui swipe`; the expert re-dumps after each action to verify.
A screenshot (`ui shot`) is the last resort.

### Consent

Sending, calling, posting, paying and deleting are the
user's: the expert prepares everything up to the final button (a pre-fill,
or the chat open with the text in the box) and reports
`awaiting-confirmation` with the app, recipient and text. The calling
agent asks you; only a re-run whose brief has `confirmed` taps Send (and
`ui tap` refuses a Send/Call/Pay-like target without `--confirmed`). At
tiers 0 and 1 you tap Send yourself. It reads only what the task needs
from the screen and does not copy chats or contacts into its report.

It may launch apps, open files (copied to `/sdcard/Download`, since other
apps cannot read Termux's home) and run read-only checks; it never
installs, changes settings, force-stops, deletes or reboots, and recommends
the command instead. lets-code writes `~/.pi/agent/agents/termux-device.md`
and `~/.pi/agent/termux/` (`bin/`: probe, ui, uitext.py; `ref/`: tiers,
screen, messaging, read on demand) on every launch on Termux and keeps
them current; elsewhere it is not listed. A file of yours by that name
(without the `# Written by lets-code` line) is left alone.

## REA (reverse engineering)

[REA](https://github.com/morluto/rea) inspects shipped software: native
binaries (with Ghidra, IDA or Hopper), Electron and JavaScript apps, .NET,
APKs, firmware and websites. It is one MCP server with about 170 tools,
roughly 65k tokens of schemas even in its compact profile, too much to keep
next to a local model's context. So lets-code never registers it in your
session: it is the expert `reverse-engineer` (see [Experts](#experts)),
whose entry in the `expert` line is all that sits in the context.
`expert({action: "run", name: "reverse-engineer", brief: {target, question,
purpose}})` (or several in `runs: [...]`) runs it with progress and in
parallel, stopped after an hour. The first run asks you to enable it and
then installs REA, with progress, in the running session; the answer is
remembered, and later launches keep the install current.

lets-code writes `~/.pi/agent/agents/reverse-engineer.md` and keeps it
current. A file of yours by that name (without the `# Written by lets-code`
line) is left alone.

The child is a fresh pi with its own agent dir, `~/.pi/agent/rea/agent`.
That dir links your models, auth, settings and extensions, so the child
uses the same server and guards, but its `mcp.json` holds only REA, and
REA's own skill loads there. The child works through REA's tools in
codemode and returns a short Answer / Evidence / Unknowns report; nothing
else reaches your session.

REA is pinned (`REA_VERSION` in the script) and installed with npm into
`~/.pi/agent/rea/runtime` by `~/.pi/agent/rea/setup` when you enable it,
about 160 MB. Native analysis needs an engine: add `GHIDRA_INSTALL_DIR` (or
REA's IDA/Hopper variables) to the `env` of the `rea` entry in
`~/.pi/agent/rea/agent/mcp.json`; lets-code keeps that env when it rewrites
the file. The REA server runs outside the bash sandbox with your user's
rights, and mandate modes that deny MCP (`plan`, `readonly`) deny it in the
child too.
