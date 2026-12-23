# lets-code

**lets-code channels the full potential of small self-hosted models into reliable, refined results: the [pi](https://pi.dev) coding agent on your own model, with a team of experts, guards and a memory.**

[![NPM Version](https://img.shields.io/npm/v/@civitas-cerebrum/lets-code?color=rgb(88%2C%20171%2C%2070))](https://www.npmjs.com/package/@civitas-cerebrum/lets-code)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
![bash 3.2+](https://img.shields.io/badge/bash-3.2%2B-4EAA25?logo=gnubash&logoColor=white)
![Linux, macOS, Windows, Termux](https://img.shields.io/badge/linux%20%7C%20macOS%20%7C%20Windows%20%7C%20Termux-supported-blue)
![vLLM, SGLang, Ollama, LM Studio](https://img.shields.io/badge/vLLM%20%7C%20SGLang%20%7C%20Ollama%20%7C%20LM%20Studio-OpenAI--compatible-orange)

lets-code is pi set up for the model on your own server, plus what lets-code ships on top of pi: a team of experts and a software factory, subagents, workflows, working modes, guards and hooks that act on every tool call, a long-term memory, sessions that message each other, and your own customisations of all of these.

It also changes how pi itself works: what thinking goes back to the model, how a conversation is compacted, bash timeouts, images, tools, the prompt and the tab title. Everything about the model is read from the server at each launch, so swapping models needs no edits here.

```text
$ lets-code
✦ lets-code my-coder (inkling-2-mini + inkling-pi) @ llm.home.example
  346k context · thinking medium · vision · 2 guards · 17 extensions
  let's code.
```

*The banner names the served model, the real model behind that name, the context window and what is on.*

## 🚀 Quick start

You need an OpenAI-compatible server (vLLM, SGLang, Ollama, LM Studio, OpenRouter) or a Claude subscription, and `bash`, `curl`, `python3` and Node 22.19+.

```bash
npx @civitas-cerebrum/lets-code setup   # asks for the endpoint and token; installs pi if missing, and the lets-code command
lets-code                               # go
```

Then ask it something:

```text
> who are you, and what can you do here?
> plan this first: move the date parsing into one module
> take this ticket through the factory: TICKET.md
```

No server? With Claude Code installed and signed in on the machine, `lets-code --claude` runs pi on Claude through it: no `lets-code setup`, no token to paste. On Windows, install with npm instead of npx; that and the other ways to install are [below](#-install).

## 💬 What you can ask for

| Say | Who answers | You get |
|---|---|---|
| `take this ticket through the factory` or `/factory` | **software-factory** | A branch in its own worktree: planned, built with tests, reviewed twice, tested and judged, with up to five fix rounds. Nothing is pushed or merged |
| `is this branch done? the criteria are in the ticket` | **acceptance-judge** | PASS, FAIL or UNVERIFIABLE per criterion with the evidence, then ACCEPT or REJECT |
| `review this diff` | **expert-reviewer**, **design-reviewer** | Bugs and edge cases, and design against the codebase's own conventions; a severity per finding and a verdict |
| `test the checkout API`, `why does this test fail?` | **tester** with `ui-tester` and `api-tester` | A risk-based test plan, the tests, the bugs and a verdict with its evidence |
| `which of these libraries has a licence we can ship?` | **researcher** | A cited report: every claim checked against two independent sources, with confidence and gaps |
| `summarise talk.mp4`, `check this recording against steps.txt` | **video** | A transcript, summary, chapters, script and subtitles, or a scan with a timeline, findings and a verdict |
| `fact-check this article` | **fact-checker** | Each claim rated with its sources, an A to F verdict and a plain-language PDF |
| `what does this binary do?` | **reverse-engineer** | An Answer / Evidence / Unknowns report, with REA's 170 tools kept out of your session |
| `make me an expert that writes commit messages from a diff` | **expert-builder** | A new expert of your own: designed, written, linted and measured |
| `plan this first` or `/plan` | **plan mode** | Read-only exploration that ends in a numbered plan you approve before anything runs |
| `remember that the staging box is slow on Mondays` | **core memory** | An entry the agent finds again in later sessions |
| `tell the other session I am rebasing` | **message tool** | A note in the other session's conversation, and whether it was seen |

On a phone running lets-code in Termux, `open this PDF` or `bring Spotify to the front` go to the **termux-device** expert. Every expert costs one line of context until used and is dormant until you say yes.

## 📦 What you get

| | What it is | More |
|---|---|---|
| 🧑‍🔬 **Experts and the software factory** | Specialists behind one `expert` tool, each with its own instructions, references and brief template. The factory takes one ticket through the developer, two reviewers, the tester, the acceptance judge and your test suite, with checkpoints you approve. | [experts](docs/experts.md) |
| 🐝 **Subagents** | A `subagent` tool runs agent files in their own pi process: one, several in parallel, or a chain. They run in the background, and you can switch into a subagent's session, steer it and come back. | [subagents](docs/subagents.md) |
| 🧭 **Working modes** | `plan`, `ask`, `auto`, `orchestration`, `yolo` and modes of your own. A mode is policy enforced on every tool call, not a request in the prompt; an allowed call costs no tokens. | [modes](docs/modes.md) |
| 🛟 **Guards and hooks** | Four guards on pi's events: **agent** (bash timeouts, test reminders, a stop for repeated calls), **grounding** (facts looked up, not guessed), **git** (a `pi/*` branch, irreversible commands refused, checkpoints) and **memory** (a runaway process killed). An OS sandbox for bash is optional. | [guards](docs/guards.md) |
| 🗂 **Memory and sessions** | A long-term memory per project and one across projects, searched on demand and kept out of context. Sessions on one machine, Claude Code's included, list and message each other. | [memory and sessions](docs/memory-and-sessions.md) |
| 🤝 **Your Claude Code project, as it is** | A project whose `.claude/` has hooks or workflow scripts is picked up by itself and read live at each start, nothing copied or converted: its `CLAUDE.md`, skills, `/commands`, agents, hooks, permission rules, MCP servers and workflows. What a project would run (hooks, servers, agents, workflows) waits until you trust the folder. Plugins, `paths:`-scoped rules and a few hook types are not supported. | [Claude Code](docs/claude-code.md) |
| ✳️ **Models: yours and Claude** | Your server's model is discovered at launch. Claude (Haiku, Sonnet, Opus, Fable) runs through Claude Code on your subscription and sits next to it in `/model`. Presets save more backends under names. | [models](docs/models.md) |
| 👋 **About and what's new** | Ask who it is, which guards are on or what the last update brought, and it answers from facts built at launch. `/about` prints the same without the model. | [about](docs/about.md) |

Every feature, with its switch, is in [docs/features.md](docs/features.md).

## ⚙️ How it works

Each launch probes your endpoints and tells pi the truth about the model. pi then runs with one extension, `lets-code`, that loads a module per feature.

```text
lets-code ──probe──▶ your server      endpoint, model id, context window, thinking, vision, images per request
    │
    └──launch──▶ pi + the lets-code extension
                   ├─ guards and hooks      before a tool call, on its result, at the end of a turn, at compaction
                   ├─ modes                 a role decides each call: allow, ask or deny
                   ├─ subagent, expert      each run its own pi process on the same server and guards
                   └─ memory, message       local files, nothing over the network
```

What it changes in pi:

- **The model's facts.** The true context window, the output cap, the thinking levels with their budgets and whether the model sees images. The output cap is reserved in pi's compaction settings, so a request cannot overflow the window.
- **Thinking sent back.** pi sends every earlier turn's thinking with each request. Here only the latest turn's goes back (disposable thinking), so a long tool loop fills the context far slower.
- **Compaction.** A summary request that would not fit the model's window is made in parts.
- **Bash.** A call gets a 300 second timeout unless it sets its own.
- **Loops.** The third identical call with the same result is rejected. Similar calls that keep returning the same result are rejected at the tenth.
- **Images.** Only as many as the server accepts per request are sent, the newest ones.
- **Tools and prompt.** `subagent`, `expert`, `memory` and `message` are added to pi's tools, and a few short sections to the system prompt. Facts about the server or about lets-code enter the context only when asked for.
- **The screen.** Its own footer (tokens, speed, context use; the real model behind a served name), a theme, and a tab title that says what the session is about: `<folder> — ✦ <session topic> — lets-code pi` on macOS.
- **Privacy.** The token lives in a mode-600 config and reaches pi through the environment. pi's telemetry is off unless you turn it on.

Design notes and the reasoning behind each decision are in [DESIGN.md](DESIGN.md); the files a launch writes are in [docs/under-the-hood.md](docs/under-the-hood.md).

## 🧰 Commands that come with it

| Command | What it's for |
|---|---|
| `lets-code` | An interactive session. Flags lets-code does not know go to pi, so `lets-code -p "fix the failing test"` works |
| `lets-code setup` | Onboarding. `setup full` turns on every optional feature, `setup granular` asks about each, `setup preset <name>` saves another backend |
| `lets-code --claude` | Claude through Claude Code (`--model claude-sonnet`, `claude-opus`, `claude-fable`) |
| `lets-code --<preset>` | A saved backend, for example `lets-code --openrouter` |
| `lets-code --mandate plan`, `--orchestration` | Start with the modes on, in a mode |
| `lets-code -c`, `-r` | Resume the last session, or pick one: it comes back in its own mode, model and thinking level (a flag on the command line wins); `/resume` in a session. See [resuming a session](docs/memory-and-sessions.md#resuming-a-session) |
| `lets-code about`, `about --new` | What lets-code is and what a launch turns on; what the last update brought |
| `lets-code sessions`, `message <to> -- <text>` | List the live sessions on this machine and send one a message from a shell |
| `lets-code video analyse <video>`, `video scan <video>` | Video analysis and screen-recording checks from a shell or CI |
| `lets-code update`, `install`, `--version` | Update to the latest release, install the command, print the version |

In a session:

| Slash command | What it does |
|---|---|
| `/plan`, `/mode`, `/orchestration` | Switch the working mode (`ctrl+alt+p` enters plan mode) |
| `/experts`, `/factory`, `/workflow` | List and enable experts; list, resume and show factory runs; run a project's workflow |
| `/subagents` | Switch into a subagent's session and back (`alt+s`) |
| `/memories`, `/sessions` | Browse, edit and forget memory entries; list the live sessions |
| `/git-guard`, `/memguard`, `/sandbox`, `/disposable-thinking` | Turn a guard or feature on or off, or show it |
| `/metrics`, `/extensions` | The minimal or full footer; lets-code's optional extensions |
| `/about`, `/about new` | The facts of this session; what the last update brought |

All flags, config keys and environment variables are in [docs/configuration.md](docs/configuration.md).

## 📥 Install

| Where | Command | Notes |
|---|---|---|
| Linux, macOS | `npx @civitas-cerebrum/lets-code setup` | Onboarding: endpoints, token, optional CA. Installs pi if missing and the `lets-code` command |
| Linux, macOS, the command alone | `npx @civitas-cerebrum/lets-code install` | Copies the release to `~/.local/bin/lets-code` (`--dir <path>`, `--system`), edits no shell profile. Then `lets-code setup` |
| Windows | `npm install -g --allow-scripts=@civitas-cerebrum/lets-code @civitas-cerebrum/lets-code` | Runs in Git Bash, started from PowerShell, cmd, Windows Terminal or Git Bash. npx works from Git Bash only. See [Windows](docs/install.md#windows) |
| Termux on Android | as on Linux | Against a server on the LAN or on Claude. Verified by hand, not in CI |

<details>
<summary><b>Without npm</b>: the script is one file</summary>

```bash
mkdir -p ~/.local/bin
curl -fsSL https://raw.githubusercontent.com/civitas-cerebrum/lets-code/main/lets-code -o ~/.local/bin/lets-code
chmod +x ~/.local/bin/lets-code
lets-code setup
```

</details>

**Requirements.** `bash` 3.2+, `curl`, `python3`. Node 22.19+ and npm for npx and for pi, which setup installs when it is missing. The test suite (70 files) runs on Linux, macOS and Windows in CI.

**The server.** vLLM needs tool calling and, for a thinking model, a reasoning parser; behind nginx set `proxy_buffering off`. See [server setup](docs/models.md#server-setup-vllm-nginx-private-tls) and [troubleshooting](docs/troubleshooting.md).

## 🔧 Under the hood

lets-code is one bash script. It writes pi's `models.json` and `settings.json` under the provider id `lets-code` and leaves your other providers and settings untouched. What you can make your own:

| Customise | How |
|---|---|
| **Experts** | Ask the `expert-builder`, or write an agent file with `expert: true`. See [build your own expert](docs/experts.md#build-your-own-expert) |
| **Agents** | A Markdown file with a name, description, tools, role and prompt in `~/.pi/agent/agents` |
| **Modes and roles** | `lets-code mandate init` writes a manifest: which tools, paths and commands a mode or a subagent's role allows, asks about or denies |
| **Hooks** | Your project's Claude Code hooks run on pi's events with Claude's stdin JSON and exit codes |
| **Project instructions, skills, commands, MCP** | Used as they are from a Claude Code project (see [what is read and what is not](docs/claude-code.md#claude-code-projects)); setup imports the MCP servers other clients already have |
| **Presets, themes, footer** | `lets-code setup preset <name>`; the lets-code theme or pi's in `/settings`; `/metrics` |

## 🚫 What lets-code is not

- **Not a Claude Code clone.** It is pi, on any OpenAI-compatible server and, through a local proxy, on Claude. Claude Code runs on Anthropic's models only. Claude Code has subagents and plugins; it has no pipeline like the software factory.
- **Not Claude Code's integrations.** No web search and fetch of its own (only the researcher expert has them), no IDE, desktop or browser integrations, no MCP over SSE or WebSocket, no model per agent: one server serves every agent.
- **Not a server.** A local model needs a server set up for tool calling and reasoning.
- **Not mature.** pi is young and this is version 0.1. The loop guard has been tested on short sessions, not on multi-hour ones. The sandbox is not available on Windows.

The full comparison is in [docs/claude-code.md](docs/claude-code.md#compared-with-claude-code), and the known limits of this release in the [release notes](docs/releases/0.1.0.md#known-limits).

## 🔄 Updating

```bash
npx @civitas-cerebrum/lets-code@latest update   # the latest release, from npm
lets-code update                                # the same, from the installed command (upgrade is the same)
lets-code update --snapshot                     # the latest commit on main
```

Each update is recorded with what it changed: `lets-code about --new`, or `/about new` in a session. See [updating](docs/updating.md) and the [changelog](CHANGELOG.md).

## 📚 Documentation

| Page | What is in it |
|---|---|
| [Install](docs/install.md) | npx, the single file, Windows, Termux |
| [What you get](docs/features.md) | Every feature in one table |
| [Configuration](docs/configuration.md) | Flags, the config file, environment variables, the metrics log, the session tag |
| [Models and servers](docs/models.md) | Server setup, thinking levels, presets, Claude through Claude Code |
| [Guards and the sandbox](docs/guards.md) | Agent, git and memory guards, the sandbox |
| [Modes and mandates](docs/modes.md) | The modes, roles and manifests |
| [Subagents](docs/subagents.md) | Agent files, parallel work and chains, subagent sessions |
| [Experts](docs/experts.md) | Every expert, the software factory, your own experts, Termux, REA |
| [Memory and sessions](docs/memory-and-sessions.md) | Core memory, resuming a session, messages between sessions, Claude Code sessions |
| [Claude Code](docs/claude-code.md) | The adapter, hooks, workflows, MCP, the comparison |
| [About and what's new](docs/about.md) · [Updating](docs/updating.md) | How it introduces itself; how an update works |
| [Troubleshooting](docs/troubleshooting.md) · [Under the hood](docs/under-the-hood.md) | Symptoms and fixes; what a launch writes, the tests, releases |

## 🤝 Contributing

`bash tests/run.sh` runs the suite CI runs on every pull request, on Linux, macOS and Windows. [DESIGN.md](DESIGN.md) has the reasoning behind each decision, and [docs/under-the-hood.md](docs/under-the-hood.md) says how a release is made.

With Claude Code, a contributor-only hook (`.claude/hooks/release-guard.mjs`) asks before anything is released. It only loads when Claude Code is started in the repository's root folder, not in a subfolder.

## 📄 License

[MIT](LICENSE)
