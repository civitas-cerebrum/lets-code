# Configuration

## Command line

```bash
lets-code                         # interactive session
lets-code -p "fix the failing test"   # one-shot; unknown args go to pi
lets-code --model other-id        # pin something for one launch
lets-code -c                      # resume the last session here (-r: pick one; see memory-and-sessions.md)
lets-code --openrouter            # a saved preset (see models.md)
lets-code --claude                # Claude through Claude Code (see models.md)
lets-code update                  # latest release from npm (--snapshot: latest main); or: npx @civitas-cerebrum/lets-code@latest update
lets-code install                 # this lets-code as the command, no onboarding (what npx @civitas-cerebrum/lets-code install runs)
lets-code about                   # what lets-code is and what a launch turns on (--new: what the last update brought)
lets-code --thinking-level low    # quieter model
lets-code --git-guard             # the git guard for one launch (off by default; /git-guard in a session)
lets-code --no-disposable-thinking  # send every turn's thinking back to the model, as pi does (/disposable-thinking in a session)
```

| Flag | Meaning |
|---|---|
| `--<preset>` / `--preset <name>` | Launch against a saved preset |
| `--claude` | Claude through Claude Code instead of a server (Haiku; `--model claude-sonnet`, `claude-opus`, `claude-fable`) |
| `--url <base>` | Endpoint for this launch (scheme and `/v1` optional) |
| `--model <id>` | Model for this launch (default: discovered); with `-c` / `-r` it wins over the resumed session's own model |
| `--context <tok>` | Context window (default: discovered, else 128000) |
| `--output-cap <tok>` | Max output tokens (default 32768) |
| `--api <dialect>` | `openai-completions` (default), `openai-responses`, `anthropic-messages`, `google-generative-ai` |
| `--thinking-level <lvl>` | `off`, `minimal`, `low`, `medium`, `high` (default `medium`, or the default you set in pi; this flag decides for one launch), `xhigh` (opt-in, 32k budget, also selectable in-session; see server setup); see [Choosing a thinking level](models.md#choosing-a-thinking-level) |
| `--vision` / `--no-vision` | Pin image input instead of probing |
| `--insecure` | Skip TLS verification |
| `--git-guard` | Launch with the git guard (off by default; `/git-guard on` in a session turns it on and remembers it) |
| `--disposable-thinking` / `--no-disposable-thinking` | Launch with or without disposable thinking (on by default; `/disposable-thinking off` in a session turns it off and remembers it) |
| `--no-mem-guard` / `--no-git-guard` / `--no-agent-guard` / `--no-grounding` | Launch without a guard |
| `--mem-guard` / `--no-mem-watch` | Launch with the memory guard on / without the RAM watcher |
| `--no-session-tag` | Send no session tag with model requests |
| `--metrics` / `--no-metrics` | Start this launch with the full / minimal footer (`/metrics` switches inside pi, and the size picked there is where later sessions start) |
| `--metrics-log <file>` | Append the footer's numbers to `<file>` as JSON lines, also without a UI (see [Metrics log](#metrics-log)) |
| `--mandate [<mode>]` / `--no-mandate` | Modes on, optionally starting in `plan`, `auto`, `ask`, `orchestration`, `yolo` or a role of yours (`--no-mandate` also turns off `/plan` and the orchestration mode a factory run switches to; `/plan`, `/orchestration` and `/mode` then say they are off) |
| `--orchestration` | Start in orchestration mode (`--mandate orchestration`): the session plans and hands the work to experts, has every delivery reviewed, and changes no file itself (`--orchestrator`, the old name, still works) |
| `-c` / `--continue`, `-r` / `--resume`, `--session <file>`, `--session-id <id>` | pi's: resume a session. It comes back in its own mode, model and thinking level; `--model`, `--thinking-level` and a mode named with `--mandate <mode>` or `--orchestration` on the same command line win, the config's do not (see [Resuming a session](memory-and-sessions.md#resuming-a-session)) |
| `--subagents` / `--no-subagents` | The `subagent` tool (on by default) |
| `--subagent-timeout <s>` | Seconds each subagent or expert task may run (default 5400; `0` = no limit) |
| `--auto-answer <s>` | Answer the agent's questions after `<s>` seconds without an answer (default `0` = off; see `AUTO_ANSWER`) |
| `--experts` / `--no-experts` | The `expert` tool (on by default, needs subagents; see [Experts](experts.md#experts)) |
| `--core-memory` / `--no-core-memory` | The `memory` tool (on by default; see [Core memory](memory-and-sessions.md#core-memory)) |
| `--sessions` / `--no-sessions` | The `message` tool and `/sessions` (on by default; see [Sessions and messages](memory-and-sessions.md#sessions-and-messages)) |
| `--about` / `--no-about` | A prompt that asks about lets-code gets the facts (on by default; `/about` works either way; see [About and what's new](about.md#about-and-whats-new)) |
| `--claude-code` / `--no-claude-code` | The Claude Code adapter with your `~/.claude` too (`CLAUDE_CODE=all`) / off; by default it switches on by itself where needed (see [Claude Code projects](claude-code.md#claude-code-projects)) |
| `--sandbox` / `--no-sandbox` | The OS sandbox for bash |
| `--verbose` | Show each probe and the full launch detail (API, output cap, guards, session tag) |

## Config file and environment

`~/.config/lets-code/config` is shell syntax, mode 600, written by setup.
Every key has an environment override, `LETS_CODE_<KEY>`, which wins.

| Key | Meaning |
|---|---|
| `BACKEND` | Empty: the server at `ENDPOINTS`. `claude`: Claude through Claude Code (see [Claude](models.md#claude-claude-code-subscription)). |
| `CLAUDE_MODELS` | The Claude models in `/model`: Claude Code aliases or full model names (default `haiku sonnet opus fable`). |
| `CLAUDE_URL` | Another machine's Claude proxy (`https://` is added when missing); empty: the proxy runs here. |
| `CLAUDE_TOKEN` | Your Claude Code token (`claude setup-token`; see [Claude](models.md#claude-claude-code-subscription)): Claude runs on it, here or on `CLAUDE_URL`. Empty: this machine's Claude Code sign-in (local proxy only). |
| `ENDPOINTS` | Space-separated base URLs, most preferred first. IPs, `localhost`, bare hostnames and `*.local` get `http://`, other domains `https://`. |
| `TOKEN` | API key. Any value works for a server without auth. |
| `CA_PATH` | Root CA for an https endpoint with a private CA (exported as `NODE_EXTRA_CA_CERTS`). |
| `MODEL`, `CONTEXT`, `OUTPUT_CAP`, `API` | Pins; empty means discovered or default. |
| `COMPACT_AT` | The share of the self-hosted model's context window, in %, at which pi compacts the conversation (default 80; 50 to 95; Claude keeps its own point). Where a full reply would not fit after that point (a large output cap in a small window), it compacts earlier, so no request is refused for its size. |
| `VISION`, `REASONING` | `true`/`false` pins; empty means probed at launch. |
| `THINKING` | Startup thinking level. Setup suggests one from the context window. |
| `GIT_GUARD`, `AGENT_GUARD`, `GROUNDING` | `false` turns a guard off. |
| `MEM_GUARD` | `true` turns the memory guard on (default `false`; `/memguard on` does it for one session). |
| `MEM_WATCH` | `false` turns the RAM watcher off (default `true`). |
| `TEMPLATE_EFFORT` | `off` skips the chat-template effort probe, `neutral` maps every level to the least-instruction value (see [server setup](models.md#server-setup-vllm-nginx-private-tls)). |
| `MANDATE`, `MODE` | `true` turns modes on; `MODE` is the start mode (empty = `auto`). |
| `LARGE_TASKS` | What a large request gets, where orchestration is there: `suggest` (default) offers orchestration in stages, plan first, or go ahead; `orchestrate` switches to orchestration at once, with a notice (without a UI only for a long spec or building in stages, with a line on stderr); `off` offers nothing (see [Large tasks](modes.md#large-tasks)). |
| `SUBAGENTS` | On by default; `false` turns the `subagent` tool off. |
| `SUBAGENT_TIMEOUT` | Seconds each subagent or expert task may run (default 5400, 90 min; `0` = no limit). A call's `timeout` and an agent file's `timeout:` go first; `/subagent-timeout` changes it for one session; a running task is extended with `subagent({action: "extend"})` (see [Subagents](subagents.md)). |
| `AUTO_ANSWER` | Seconds without an answer before a question the agent's work waits on answers itself (default `0` = off; 5 to 86400, `on` = 120). For a session left running alone: plan and mode offers go ahead (the first offer, as in the dialog), a finished plan is executed, factory and stage-plan checkpoints approve (a stuck run goes to the final approval, a failed stage or an unreviewed one stops), and permission asks (mandate, Claude Code rules) are denied. The dialog shows the countdown and the answer it will take; Esc is still Esc. `/auto-answer [<seconds>\|2m\|on\|off]` changes it for one session; `LETS_CODE_AUTO_ANSWER` overrides the config. |
| `EXPERTS` | On by default (with subagents); `false` turns the `expert` tool off and lists no expert. Each expert is enabled in a session, not here (see [Experts](experts.md#experts)); `TERMUX=true` / `REA=true` from earlier versions are migrated once and then ignored. |
| `CORE_MEMORY`, `CORE_MEMORY_HEADLINES` | On by default; `false` turns the `memory` tool off. `CORE_MEMORY_HEADLINES` (0..5, default 3) is how many of the newest entries a session starts with in its prompt; a subagent's session starts with none (see [Core memory](memory-and-sessions.md#core-memory)). |
| `SESSIONS` | On by default; `false` turns the `message` tool and `/sessions` off (see [Sessions and messages](memory-and-sessions.md#sessions-and-messages)). |
| `ABOUT` | On by default; `false` stops a prompt about lets-code from getting the facts. `/about` and `lets-code about` stay (see [About and what's new](about.md#about-and-whats-new)). |
| `SANDBOX` | `true` turns the feature on. |
| `METRICS` | lets-code draws pi's footer in one style, in two sizes. Minimal (default): `↑222k ↓25k · 161.7 tok/s · 22.0%/262k (auto)`: tokens sent (cached included) and received, the session's generation speed with a small spinner while a response streams, context use. Full: the directory and branch with the model and thinking level on a first line, then the same line with the latest request's cache hit rate, cost, and the latest response's time to first token and output tokens (two lines that keep their height: `↑222k ↓25k · 22.0%/262k (auto) · cache 198k (86%) · $0.012` and `⠸ 161.7 tok/s · TTFT 1.0s · 2.7k out`; on a narrow terminal the cache shortens to its hit rate, then cost, cache, output and TTFT drop; TTFT is the time to the first token; a line too wide for the terminal breaks between parts onto a second line; only if two lines are not enough do cost, cache, output and TTFT drop, in that order). `true` starts in the full size; `/metrics` (or `/metrics on\|off`) switches inside pi, and the size picked there is remembered (`~/.pi/agent/lets-code-state.json`): later sessions start in it, ahead of `METRICS`; `--metrics` / `--no-metrics` / `LETS_CODE_METRICS` decide for one launch without changing it. tok/s counts from each response's first streamed token, so prompt processing is not in it. The footer follows the session on screen: in a subagent's session (`/subagents`) its numbers, model and thinking level are that subagent's own (the minimal size starts with its name and level, `scout • low · ↑10k ↓3.0k · …`), and back in the main session they are the main session's again. |

Listing several endpoints lets one config follow you around:
`http://localhost:8000 https://llm.home.example` works on the server box,
on the LAN and over a VPN.

### Metrics log

`--metrics-log <file>` (or `LETS_CODE_METRICS_LOG=<file>`) has the footer
extension append one JSON object per line to `<file>` as things happen, for
harnesses and benchmarks. It works without a UI (`-p`, `--mode json`), and
subagents inherit it and write the same file with their `depth`. The file is
only appended to; one that cannot be written is skipped. Every record has
`type`, `ts` (ISO time), `depth` (0 = the top session) and `pid`; times are
in ms, `null` where unknown:

```json
{"type":"session","ts":"…","model":"qwen3.8-27b","provider":"lets-code","context_window":262144,"thinking_level":"medium","depth":0,"pid":4242}
{"type":"request","ts":"…","ttft_ms":500,"gen_ms":2000,"output_tokens":100,"input_tokens":10000,"cached_tokens":8000,"cache_hit_pct":80,"tok_s":50,"estimated":false,"thinking_level":"medium","stop_reason":"toolUse","depth":0,"pid":4242}
{"type":"prompt","ts":"…","duration_ms":4300,"requests":2,"tool_calls":4,"subagent_calls":3,"subagent_tasks":6,"outcome":"completed","depth":0,"pid":4242}
{"type":"session_end","ts":"…","reason":"quit","duration_ms":8000,"prompts":2,"requests":3,"tool_calls":4,"subagent_calls":3,"subagent_tasks":6,"input_tokens":20100,"output_tokens":150,"cached_tokens":18000,"depth":0,"pid":4242}
```

`request`: one per model response; `ttft_ms` from sending to the first
streamed token, `gen_ms` from there to the end, `input_tokens` every prompt
token sent (cached included), `cached_tokens` the cache reads, `estimated`
when the provider gave no output count. `prompt`: one per user prompt, until
pi settles; `outcome` is `completed`, `interrupted` or `error`;
`subagent_tasks` counts each subagent call's tasks or chain steps.
`session_end`: the session's totals at shutdown.

## Session tag

Each launch picks an id, `<host>:<project>:<random>` (shown on the launch
line), and every model request carries it as `X-Lets-Code-Session` and at the
end of the User-Agent (`pi (...) lets-code/<id>`). Subagents add
`/sub<depth>.<pid>`. A proxy in front of the model server can then tell
concurrent sessions apart without reading request content: nginx's default
`combined` log already records the User-Agent, or log the header itself with
`$http_x_lets_code_session` in a `log_format`. Only headers change; nothing
reaches the model. Off with `--no-session-tag` or `LETS_CODE_SESSION_TAG=false`.
