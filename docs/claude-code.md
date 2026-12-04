# Claude Code

A project set up for Claude Code works here as it is. Claude models through Claude Code are in
[Models and servers](models.md#claude-claude-code-subscription).

## Claude Code projects

A repo whose `.claude/` folder (from the
working folder up to the git root) has hooks in its settings or workflow
scripts works in lets-code without edits: the adapter switches on by itself
there, reads that project's `.claude` where Claude Code keeps it, at each
start, and copies or converts nothing. Anywhere else it does nothing at all,
so a folder with only skills or commands, or your home folder, is left to
pi alone. The launch line says what was found, e.g.
`claude code: 2 commands, 1 skill, 2 hooks, 1 workflow`.

Your own `~/.claude` (its hooks, skills, commands, agents, workflows,
CLAUDE.md, MCP servers and env) is not taken over: it was written for Claude
Code, not for this model, and claude.ai's synced skills there collide by
name. `CLAUDE_CODE=all` (config or `LETS_CODE_CLAUDE_CODE=all`, or
`--claude-code`) brings it in everywhere, as the table below describes. The
home folder's `.claude` never counts as a project. Skills are handed to pi
one folder each: a name pi already has (its own skills) or a second copy of
a name is left out, so there are no skill conflicts. Off with
`--no-claude-code` or `CLAUDE_CODE=false`.

What is read (the `~/.claude` parts only with `CLAUDE_CODE=all`):

| Claude Code | In lets-code |
|---|---|
| `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md` (from the folder up), `~/.claude/CLAUDE.md`, `.claude/rules/*.md` without `paths:` | Context files next to pi's own `AGENTS.md`/`CLAUDE.md`, in Claude's order; `@path` imports are followed (4 hops, each file once; outside the project only in a trusted folder) |
| `.claude/skills/` (up to the git root), `~/.claude/skills/` | pi skills: name and description in the prompt, the body read on use; also `/<name> [args]` |
| `.claude/commands/**/*.md`, `~/.claude/commands/` | `/<name>`, `/<dir>:<name>`; `$ARGUMENTS`, `$ARGUMENTS[N]`, `$N` (from 0), named `arguments`, `` !`cmd` `` and ```` ```! ```` blocks run first, `@file` attached; the project's wins over yours |
| `.claude/agents/*.md`, `~/.claude/agents/` | Agents of the `subagent` tool; `tools`/`disallowedTools` mapped to pi's (`Glob` is `find`; tools pi lacks are dropped), `effort` is the thinking level, `permissionMode: plan` the readonly role; `model` and `color` are ignored. A pi agent of the same name wins |
| `hooks` in `~/.claude/settings.json`, `.claude/settings.json`, `.claude/settings.local.json` | Run on pi's events: PreToolUse, PostToolUse, PostToolUseFailure, UserPromptSubmit, SessionStart (startup, resume, clear, compact, fork), Stop, SubagentStop (in subagents), SubagentStart, PreCompact, SessionEnd, Notification (when lets-code waits for an answer). Claude's stdin JSON (tool names and arguments in Claude's names, `transcript_path` is pi's session file); lets-code's agents are Claude Code's subagents to hooks: in a subagent, and in an outside child (another extension's agent in the session), every hook gets the main session's `session_id` and `transcript_path` with `agent_id` (the run) and `agent_type` (the agent's name), SubagentStart and SubagentStop (with `agent_transcript_path`, the agent's own file; matchers match `agent_type`) take the place of SessionStart, Stop and SessionEnd, and its task is no UserPromptSubmit; the `subagent` tool, and the `expert` tool when it starts one, are `Agent` to matchers (`Task` matches too), `sh -c` in the project with `CLAUDE_PROJECT_DIR`, in parallel, identical commands once, Claude's timeouts; exit 0 / 2 / other and the JSON output (`continue`, `decision`, `permissionDecision`, `updatedInput`, `additionalContext`, `updatedToolOutput`, `systemMessage`) as Claude defines them. `disableAllHooks` is honoured. A snapshot is taken at session start |
| `permissions.allow` / `ask` / `deny` | deny blocks the call, ask asks you (blocks without a UI), allow skips the mandate's question; a bare tool name in deny removes the tool. `Bash(npm run test *)`, `Bash(git:*)`, `Read(./secrets/**)`, `Edit(/src/**)`, `//abs`, `~/`, `mcp__server`, `Agent(name)`. lets-code's guards and mandate denials still apply on top |
| `.mcp.json`, `mcpServers` in `~/.claude.json` (user and local scope) | Registered with pi's MCP; `${VAR}` / `${VAR:-default}` expanded; `.mcp.json` servers need the folder trusted and Claude's approval (`enableAllProjectMcpServers`, `enabledMcpjsonServers`, `disabledMcpjsonServers`) or a yes to lets-code's question |
| `.claude/workflows/*.js`, `~/.claude/workflows/` | A `workflow` tool and `/<name> [args]` / `/workflow <name>`; `agent()` (one child pi each, `schema` for JSON answers), `parallel()`, `pipeline()`, `phase()`, `log()`, `args`, at `LETS_CODE_SUBAGENT_CONCURRENCY` agents at a time. Needs subagents on |
| `env` in the settings files | Exported into pi's environment at launch |

Context cost: the adapter itself adds nothing to the prompt. What a project
brings is what Claude Code would load too: its CLAUDE.md files and one line
per skill. The `workflow` tool exists only where workflow scripts do (one
short line), and a prompt that asks for a workflow (its name with "workflow",
`/name`, or wording close to its description) adds a two-line section naming
it, kept for the session. Hook output reaches the model only as Claude
defines it. The skills claude.ai syncs into `~/.claude/skills/synced/` are
left out (about 15 KB for tools that are not here;
`LETS_CODE_CLAUDE_SYNCED_SKILLS=1` brings them in).

### Trust

Your own files (`~/.claude`, `~/.claude.json`) always count. A
project's hooks, `.mcp.json` servers, settings `env`, allow rules, agents,
workflows and the `` !`cmd` `` of its commands run only in a trusted folder:
trusted in Claude Code (its trust dialog for the folder or a parent), in pi
(`/trust`), or by your answer to lets-code's own question, asked once with
the list of what would run and remembered in
`~/.pi/agent/lets-code-state.json`. Without a UI an undecided folder's
project parts are skipped with a one-line note. deny and ask rules apply
everywhere; they only tighten.

**Not supported:** hook types `prompt`, `agent` and `mcp_tool` (skipped),
hooks in skill or agent frontmatter, the events pi has no moment for
(PermissionRequest, PostToolBatch, the task, worktree, file and model-switch
events, InstructionsLoaded, ConfigChange), `asyncRewake`, SSE and WebSocket
MCP servers, `paths:`-scoped rules and lazily loaded subdirectory CLAUDE.md
files, `WebFetch`/`WebSearch` (pi has no such tools), `defaultMode` and
`additionalDirectories`, per-agent models (lets-code serves one), skill
`context: fork`, managed (enterprise) settings, and plugins.

## MCP

pi has MCP built in: `~/.pi/agent/mcp.json` and `.pi/mcp.json` use the same
`mcpServers` shape as the other MCP clients, `pi mcp add` adds a server,
`/mcp` manages them, and tools arrive as `mcp__server__tool` through
codemode so their schemas stay out of the context. `lets-code setup full`
or `granular` imports servers it finds in `.mcp.json`,
`~/.config/mcp/mcp.json`, `~/.claude.json` or `~/.cursor/mcp.json`. Mandate
roles see every MCP call and can allow, ask or deny per server.

## Compared with Claude Code

lets-code is the [pi](https://pi.dev) coding agent set up for your own model,
with what lets-code ships on top of it; it is not a Claude Code clone. Where it stands:

- **Your own hardware.** Any OpenAI-compatible server (vLLM, SGLang, Ollama,
  LM Studio, OpenRouter) and, through its proxy, Claude on a Claude
  subscription. Claude Code runs on Anthropic's models only.
- **It works, not only connects.** The context window, thinking and vision
  are read from the server at each launch, and the output cap is reserved
  so a session never overflows. The guards catch what a small model gets
  wrong: a `reset --hard`, an untested refactor, a bash call that never
  returns, a fact guessed instead of looked up.
- **Modes as policy, not prompts.** `plan`, `ask`, `orchestration` and roles
  for subagents are enforced on every tool call, with zero tokens on
  allowed calls. Claude Code's permission rules and `.claude/` hooks keep
  working here through the adapter.
- **Experts and the factory.** Specialists that cost one line of context
  until used (a tester with its team, two reviewers, an acceptance judge, a
  researcher, a video expert, a fact-checker, a reverse engineer, an expert
  builder) and a
  software factory
  that takes a ticket through plan, build, reviews, tests and a judge in its
  own worktree. Claude Code has subagents and plugins; it has no pipeline.
- **Subagent sessions** you can switch into, steer and bring back, as live
  as the main one.
- **What it lacks.** Claude Code's own web search and fetch (here only the
  researcher expert has them), its IDE, desktop and browser integrations,
  MCP over SSE and WebSocket, a model per agent (one server serves every
  agent), and the maturity: pi is young and this is version 0.1. A local
  model needs a server set up for tool calling and reasoning (see
  [server setup](models.md#server-setup-vllm-nginx-private-tls)), and no guard makes
  a 27B model a frontier model on hard tasks.
