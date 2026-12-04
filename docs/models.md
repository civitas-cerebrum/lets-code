# Models and servers

What lets-code reads from your server at each launch is in [What you get](features.md) (discovery, the
thinking and vision probes, images per request) and in [Under the hood](under-the-hood.md).

## Server setup (vLLM, nginx, private TLS)

vLLM needs tool calling and, for thinking models, a reasoning parser:

```bash
vllm serve Qwen/Qwen3-32B --max-model-len 131072 \
  --enable-auto-tool-choice --tool-call-parser hermes --reasoning-parser qwen3
```

Behind nginx, set `proxy_buffering off` so tokens stream. For a private CA
(mkcert, step-ca), give setup the public root certificate. The winning
https endpoint must be trusted, or launched with `--insecure`.

With a reasoning parser, vLLM also enforces the per-level thinking budget
pi sends (`thinking_token_budget`), so a model cannot think its way through
the whole output cap.

`xhigh` is opt-in: start with it (`--thinking-level xhigh` or
`THINKING=xhigh`) or pick it in the session. pi on its own clamps it to
`high` (same 16k budget, same template value); lets-code gives it a 32k
thinking budget (through `samplingParamsByThinkingLevel`) and the template's
`xhigh` effort value. That needs an output cap of at least 40k (budget plus
8k of answer). With no pinned `OUTPUT_CAP`, xhigh requests get a 48k cap of
their own while the other levels keep the default, so `xhigh` can be picked
at any startup level; with `xhigh` as the startup level the default cap
itself rises to 48k. Either way never above a quarter of the context, so
windows under 160k keep `xhigh` clamped to `high` (with a note at launch
when it is the startup level). A pinned cap of 40k or more enables `xhigh`
as well; a smaller pinned cap leaves it clamped. `max` stays clamped by pi:
to `xhigh` when it is enabled, otherwise to `high`.

Some chat templates carry their own effort control (Qwen3.8 takes
`reasoning_effort`: `low`, `medium`, `xhigh`, default `xhigh`). At launch
lets-code renders the prompt through vLLM's `/tokenize` with each candidate
value; if the template reacts, pi's levels are mapped to the nearest
accepted value and the launch line shows the mapping. `TEMPLATE_EFFORT=off`
skips this; `TEMPLATE_EFFORT=neutral` maps every level to the value with the
least instruction (Qwen3.8: `medium`, which adds none), so levels differ
only in budget.

## Choosing a thinking level

New sessions start at `medium` (or `THINKING=` from the config). A level
you pick in a session (Shift+Tab, `/thinking`, Enter in the thinking
selector) is that session's alone: `/resume` brings it back, a new session
starts at the default again. A level picked while a subagent's session is
open is that subagent's.
The default changes only where you set it: the thinking selector's
set-as-default key (pi's `app.thinking.save`), pi's settings menu (the
model's thinking level), or `lets-code setup`. lets-code notices the first
two at its next launch and keeps them per model in
`~/.pi/agent/lets-code-state.json`. `--thinking-level` or
`LETS_CODE_THINKING` decide for one launch without changing it. Subagents
start at `medium` unless their agent file sets `thinking:`.

Measured October 2026 with pi against Qwen3.8-27B (local vLLM, and the same
model on OpenRouter), on six Python tasks from easy to hard, scored by
hidden tests the agent never sees (11 rounds, about 190 sessions):

| Level | Verdict |
|---|---|
| `off` | Fastest on easy and medium tasks, equally correct there; on hard tasks it thrashes (100-170 turns) and usually ends a test or two short. |
| `medium` (default) | The quality bar: strongest first drafts, fully correct on the hard task 2 of 2 times on OpenRouter at 18-19 minutes, and stops on its own. |
| `high` | Worst: rambles, times out, scores lowest. For Qwen3.8 it also brings the template's "consider plausible alternatives" instruction (see server setup). |

The fixes that helped at every level are on by default: per-level hard
thinking budgets, the template effort mapping, bash timeouts, cut-off reply
recovery, execution-based verification, and the wrap-up note. Raw data and
the harness live outside this repo.

## Presets

A preset is another backend saved under a name: a different server, a
gateway like OpenRouter, or a second model on the same box.

```bash
lets-code setup preset            # onboarding: asks the name, server, token, model
lets-code setup preset qwen       # the same, name given
lets-code presets                 # list them
lets-code --qwen                  # launch one (or: --preset qwen)
```

Setup asks for the endpoints, token, CA (for https) and model, then probes
the model for thinking and image input like the main setup. A gateway lists
hundreds of models, so give it a model id; the context window is read from
that model's entry.

Presets live in `~/.config/lets-code/presets/<name>` (shell syntax, mode
600), with the same keys as the config. A preset is applied on top of the
config, so guards and optional features still come from the config, and any
config key can be added to a preset to override it. Environment variables and
flags still win. Each preset registers with pi as its own provider,
`lets-code-<name>`, so two sessions on different presets never rewrite each
other's backend. Names can't shadow a lets-code or pi option.

## Claude (Claude Code subscription)

```bash
lets-code --claude                       # Claude Haiku
lets-code --claude --model claude-opus   # or claude-sonnet, claude-fable
```

Needs [Claude Code](https://claude.com/claude-code) installed and signed in
(`claude auth login`); a Claude subscription covers it, with no API key.
A config with `BACKEND=claude` starts every launch on it. In `lets-code
setup`, enter a lets-code Claude proxy as the endpoint (`lets-code
claude-remote` on its machine) and paste your Claude Code token at the token
prompt: a token that starts with `sk-ant-oat` makes the endpoint a Claude
proxy, so the same config then launches Claude.

### Picking a model in pi

Wherever Claude Code is installed, every launch
registers the Claude models with pi as the provider `Anthropic` (listed as
`claude-haiku [Anthropic]`; it was `lets-code-claude` before, and saved settings
follow the rename), so
`/model` lists them next to your server's model and switches to one mid-session.
Ctrl+S on a Claude model there saves it as pi's default, and later launches
without a preset or `--url` start on it (Ctrl+S on your server's model goes
back). `CLAUDE_MODELS` in the config sets the list: Claude Code's aliases
(`haiku sonnet opus fable`, the default, listed as `claude-<alias>`) or full
model names such as `claude-opus-5-5`. A saved preset named `claude` adds to
the built-in one, e.g. `MODEL="claude-sonnet"`.

### How it works: a proxy sidecar

pi talks to Claude the way it talks to a
vLLM server, over an OpenAI-compatible API. Behind that API is a small proxy
that lets-code ships in its `claude` module and runs as a **sidecar**: a
background process of its own, next to pi rather than inside it.

```
pi session ─┐                              ┌─ claude -p  (conversation 1)
pi session ─┼─ HTTP ─▶ proxy sidecar ──────┼─ claude -p  (conversation 2)
subagents  ─┘         127.0.0.1:8795       └─ ...
                      one per user          each: Claude Code's tools off,
                                            pi's tools over MCP
```

- **Started by default, on the same machine.** The first session on a
  Claude model (`--claude`, `BACKEND=claude`, or a Claude model picked in
  `/model`) starts the sidecar before its first request. Nothing to set up.
- **Survives session changes.** The sidecar is detached from the session that
  started it: `/new`, `/resume`, switching models, quitting pi or closing the
  terminal leave it running, and every later session and subagent on the
  machine shares it. A conversation you come back to continues in its claude
  process while that is alive; idle claude processes close after 10 minutes
  (`IDLE_TTL_S`), and a conversation that no longer has one is replayed into a
  fresh process.
- **Restarts on its own when needed.** If the sidecar stopped (a reboot, a
  crash), the next Claude request starts it again; if lets-code was updated,
  the next session replaces the older sidecar with the new code.
- **One conversation, one claude process.** Each conversation runs in one
  long-lived `claude -p` process with Claude Code's own tools off. pi's tools
  reach Claude through MCP, so Claude calls them natively: the call goes to
  pi as a tool call, pi runs it, and the result goes back into the same
  process, which carries on. Follow-up turns go to the same process too, so
  Claude's prompt cache keeps working. Your claude.ai connectors, skills,
  hooks and CLAUDE.md stay out of it.

Checking on it and stopping it:

```bash
curl -s 127.0.0.1:8795/status    # the sidecar's live conversations (model, effort, state)
tail ~/.pi/agent/lets-code-claude/proxy.log
kill "$(curl -s 127.0.0.1:8795/health | python3 -c 'import json,sys; print(json.load(sys.stdin)["pid"])')"
```

A stopped sidecar comes back with the next Claude request. The port is
`LETS_CODE_CLAUDE_PORT` (default 8795).

### Cost

pi's cost figures for Claude use Anthropic's API rates, so on a
subscription they read as what the same use would cost on the API.

### Using another machine's sidecar

By default every machine runs its own
sidecar, as above. A machine where Claude Code is slow or missing (a phone)
can use another machine's sidecar instead, and then starts none of its own.
On the serving machine, `lets-code claude-remote` starts the proxy and says
what to set; on the other machine, in its config (with `BACKEND="claude"` to
make it the default) or in `presets/claude` (or through setup, as above):

```bash
CLAUDE_URL="https://claude.example.net"   # a reverse proxy in front of 127.0.0.1:8795
CLAUDE_TOKEN="sk-ant-oat01-..."           # your Claude Code token, see below
```

The proxy runs that machine's conversations on the token, so they use the
token owner's subscription, never the serving machine's own login, and two
tokens never share a process. pi's tools still run on the machine pi runs
on. The proxy listens on 127.0.0.1 only; a request that comes through a
reverse proxy (one that sets `X-Forwarded-For`, as nginx does with
`proxy_set_header X-Forwarded-For`) is refused without a token. Give the
reverse proxy `proxy_buffering off` and a long `proxy_read_timeout`, and
keep it to your own network or VPN. Only a request with such a header counts
as remote: a forwarder that sets none (`ssh -R`, `socat`) makes every
request look local, and a local request without a token runs on this
machine's own sign-in, as does anyone else who can reach 127.0.0.1:8795 on
this machine. Each token holds at most 4 conversations at a time
(`MAX_SESSIONS_PER_TOKEN`), so one caller cannot take every process slot.

### Security

A local request without a token runs on this machine's Claude
sign-in, for anyone who can reach 127.0.0.1:8795 on it: every local user
and process. `CLAUDE_TOKEN` sits in the mode-600 config (or preset file),
never on a command line or in a URL. The proxy is made for your own
network or VPN behind a reverse proxy, never for the open internet.

### Getting the token

On any machine where Claude Code is signed in with
your Claude subscription (the phone itself works too):

```bash
claude setup-token
```

It opens a sign-in page in the browser (or prints its address to open
elsewhere), and after you approve it prints a long-lived token that starts
with `sk-ant-oat01-`. Copy it into `CLAUDE_TOKEN`. It works on its own
machine too: with `CLAUDE_TOKEN` set, the local proxy runs your sessions on
the token, so Claude Code there need not be signed in; without it, a local
proxy uses that machine's Claude Code sign-in. Treat it like a password:
it works for your subscription wherever it is used. If the token is wrong, the launch says so (`401`), and a token Anthropic
rejects shows up as "OAuth access token is invalid" on the first request.

### Thinking and switching

pi's thinking level is Claude Code's effort:
`low`, `medium` (the default), `high`, `xhigh`, `max`; `off` is Claude Code's
thinking off (the model may still think a little), and there is no `minimal`.
`/thinking` and `/model` change the running conversation in place, the way
`/effort` and `/model` do in Claude Code; only switching to `off` or `max`, or
away from `off`, restarts it (with the conversation replayed). Thinking shows
as Claude's thinking summaries.
