#!/usr/bin/env bash
# `lets-code about`: the facts built from the feature table and the launch's
# switches (a sample session: features on and off both listed, the real model
# behind the served name shown), what `about --new` says from an update
# record (and without one, and from one whose changes could not be fetched),
# and the command itself outside and inside a session. No server, no pi.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
src="${here}/../lets-code"
d="$(mktemp -d "${TMPDIR:-/tmp}/lets-code-about.XXXXXX")"
trap 'rm -rf "${d}"' EXIT
fail=0
check() { if [ "$2" = "$3" ]; then echo "ok    $1"; else echo "FAIL  $1: got '$2', want '$3'"; fail=1; fi; }
has() { if printf '%s\n' "$2" | grep -qF -- "$3"; then echo "ok    $1"; else echo "FAIL  $1: no '$3' in:"; printf '%s\n' "$2" | sed 's/^/        /'; fail=1; fi; }
hasnt() { if printf '%s\n' "$2" | grep -qF -- "$3"; then echo "FAIL  $1: '$3' is there"; fail=1; else echo "ok    $1"; fi; }

# ---- the renderer, with a session's state (the about section cut out of the script)
python3 - "${src}" "${d}/about.sh" <<'PY'
import sys
s = open(sys.argv[1], encoding="utf-8").read()
i = s.find("\n# ------------------------------------------------------------------- about\n")
j = s.find("\n# ------------------------------------------------------------------ update\n", i)
if i < 0 or j < 0: sys.exit("cannot find the about section in lets-code")
open(sys.argv[2], "w", encoding="utf-8", newline="\n").write(s[i:j] + "\n")
PY
# the agent files of a machine: a built-in expert with its team, a team-only one, the user's own expert, a starter agent,
# and one for another platform; the tester is enabled
mkdir -p "${d}/pi/agents"
agent() { printf -- '---\n%s\n---\nbody\n' "$2" > "${d}/pi/agents/$1.md"; }
agent tester "# Written by lets-code (tester); regenerated on launch.
name: tester
description: Software testing of any kind with QA discipline
team: ui-tester, api-tester
expert: true"
agent ui-tester "# Written by lets-code (ui-tester); regenerated on launch.
name: ui-tester
description: Browser and mobile UI testing
expert: true
route: false"
agent developer "# Written by lets-code (developer); regenerated on launch.
name: developer
description: Implements a ticket from its acceptance criteria.
expert: true
route: false"
agent config-doctor "name: config-doctor
description: Converts and validates config files
expert: true"
agent scout "name: scout
description: Fast read-only recon of a codebase"
agent phone "# Written by lets-code (termux-device); regenerated on launch.
name: termux-device
description: Phone tasks on this Android device
platform: android
expert: true"
printf '{"experts":{"tester":true}}' > "${d}/pi/lets-code-state.json"
session() {  # session facts|news|json: a launch that decided this
    (
        CONFIG_DIR="${d}/cfg/lets-code"; CONFIG_FILE="${CONFIG_DIR}/config"; LETS_CODE_VERSION="main-bbbbbbb"; PI_AGENT_DIR="${d}/pi"
        native_path() { printf '%s\n' "$1"; }; lc_remembered() { :; }; log() { echo "$1"; }
        . "${d}/about.sh"
        LC_ACTIVE="backend git-guard agent-guard disposable-thinking compaction-fit image-limit grounding session-tag footer mandate subagents experts factory core-memory sessions about"
        GG_MODE=on; DT_MODE=on; MG_MODE=process; MEM_GUARD=false
        unset LETS_CODE_MANDATE_ON LETS_CODE_SANDBOX_ON LETS_CODE_COMPACTION_FIT
        LETS_CODE_MAX_IMAGES=4; LETS_CODE_ABOUT_ON=1
        AB_SCOPE=session; AB_PI="1.0.3"; AB_MODEL="qwen3.8-27b"; AB_REAL="inkling-2-mini + inkling-pi"; AB_HOST="llm.example:8000"
        AB_PRESET=""; AB_CONTEXT=262144; AB_THINKING=medium; AB_VISION=true; AB_NOTES="image-limit=at most 4 per request"
        about_decide session
        about_render "$1"
    )
}
f="$(session facts)"
has "facts: lets-code and its version" "${f}" "lets-code main-bbbbbbb is the pi coding agent (pi 1.0.3) set up for a model on your own server, with what lets-code ships on top of pi"
has "facts: the served model and the real one behind it" "${f}" "- model qwen3.8-27b (the model behind that served name: inkling-2-mini + inkling-pi) at llm.example:8000"
has "facts: context, thinking, vision" "${f}" "- context 262k tokens, thinking medium, vision yes"
on="$(printf '%s\n' "${f}" | sed -n '/^On in this session/,/^Off, available/p')"
off="$(printf '%s\n' "${f}" | sed -n '/^Off, available/,/^Outside a session/p')"
has "on: the git guard, with how to switch it" "${on}" "- git guard: work happens on a pi/* branch"
has "on: ... by its slash command" "${on}" "/git-guard on or off (remembered)"
has "on: the image limit with what the launch found" "${on}" "- image limit (at most 4 per request):"
has "on: about itself" "${on}" "- about: "
has "off: the sandbox, with how to turn it on" "${off}" "- sandbox: bash is confined by the OS"
has "off: ... by flag or config key" "${off}" "--sandbox or SANDBOX=true"
has "off: the mandate (written for /plan, not on)" "${off}" "- mandate (modes):"
has "off: the memory guard (the watcher alone is not the guard)" "${off}" "- memory guard:"
has "off: Claude models (no module written)" "${off}" "- Claude models:"
hasnt "on: no sandbox there" "${on}" "- sandbox:"
hasnt "off: no git guard there" "${off}" "- git guard:"
check "counts in the headings" "$(printf '%s\n' "${f}" | grep -cE '^(On in this session \(14\)|Off, available \(5\)):$')" 2
hasnt "internal modules are not listed" "${f}" "software factory engine"
has "outside a session: update, from npx too" "${f}" "- lets-code update, or npx @civitas-cerebrum/lets-code@latest update; lets-code update --snapshot:"
has "outside a session: install" "${f}" "- npx @civitas-cerebrum/lets-code install; lets-code install --dir <path>:"
check "every listed feature once" "$(printf '%s\n' "${f}" | sed -n '/^Switches:$/,$p' | grep -c '^- .*: .*\. ')" 19
# what lets-code ships, before the switches: it is not introduced as a launcher
has "ships: more than a launcher" "${f}" "It is more than a launcher"
has "ships: it changes pi too" "${f}" "It also changes how pi itself works"
check "ships: the sections, in order" "$(printf '%s\n' "${f}" | grep -oE '^(What lets-code ships|Experts|Subagents|Working modes|Workflows|Hooks|What lets-code changes in how pi works|Customisation|Switches)' | tr '\n' '|')" "What lets-code ships|Experts|Subagents|Working modes|Workflows|Hooks|What lets-code changes in how pi works|Customisation|Switches|"
has "experts: counted, with the enabled ones" "${f}" "Experts (3, 1 enabled here;"
has "experts: a built-in one with its team, enabled" "${f}" "- tester: Software testing of any kind with QA discipline; its team: ui-tester (enabled)."
has "experts: the user's own" "${f}" "- config-doctor (your own): Converts and validates config files (dormant until enabled with /experts)."
has "experts: a stage that is on no team is listed" "${f}" "- developer: Implements a ticket from its acceptance criteria (dormant"
hasnt "experts: a team-only one has no line of its own" "${f}" "- ui-tester:"
hasnt "experts: another platform's is left out" "${f}" "termux-device"
has "subagents: the agent files" "${f}" "Subagents (1 agent files; the subagent tool is on): scout (fast read-only recon of a codebase)."
has "modes: the mandate's state" "${f}" "Working modes (policy enforced on every tool call, not a request in the prompt; an allowed call costs no tokens; the mandate is off here: --mandate or MANDATE=true turns it on; /plan works without it):"
for m in plan ask auto orchestration yolo "your own"; do has "modes: ${m}" "${f}" "- ${m}: "; done
has "workflows: the factory's pipeline" "${f}" "- software factory: a ticket goes through a pipeline in its own git worktree and branch"
has "hooks: the user's" "${f}" "- your hooks: a project's Claude Code hooks (PreToolUse, PostToolUse"
has "pi: thinking" "${f}" "- thinking sent back: pi sends every earlier turn's thinking with each request; here only the latest turn's goes back."
has "pi: bash" "${f}" "- bash: pi's bash tool has no default timeout; here a call gets 300 seconds unless it sets its own."
has "custom: how to write your own modes" "${f}" "Run \`lets-code mandate init\` for a project manifest."
j="$(session json)"
check "json: facts, news and the terms a question may name" "$(printf '%s' "${j}" | python3 -c '
import json, sys
a = json.load(sys.stdin)
t = a["terms"]
print(a["facts"].startswith("lets-code main-bbbbbbb"), a["news"].startswith("This is lets-code"), "git guard" in t, "/git-guard" in t, "/about" in t, "sandbox" in t, "/pi" in t, "/commands" in t)')" "True True True True True False False False"

# ---- what the update record says
mkdir -p "${d}/cfg/lets-code"
n="$(session news)"
has "no record: said so" "${n}" "No update is recorded on this machine"
has "no record: the version" "${n}" "This is lets-code main-bbbbbbb."
cat > "${d}/cfg/lets-code/updates.json" <<'JSON'
{"updates": [
 {"from": "main-aaaaaaa", "to": "main-bbbbbbb", "mode": "snapshot", "at": "2026-12-04T09:00:00Z", "source": "merged pull requests", "changes": ["#120 Banner: show the model behind a served name", "#118 Loop guard: the same call several times in one message counts too"]},
 {"from": "0.1.0", "to": "main-aaaaaaa", "mode": "snapshot", "at": "2026-12-01T09:00:00Z", "source": null, "changes": [], "error": "GitHub's compare API gave no answer"},
 {"from": "0.0.9", "to": "0.1.0", "mode": "release", "at": "2026-11-20T09:00:00Z", "source": "the changelog", "changes": ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"], "more": 5}
]}
JSON
n="$(session news)"
has "news: the latest update" "${n}" "- 2026-12-04: main-aaaaaaa -> main-bbbbbbb (snapshot), 2 changes from merged pull requests:"
has "news: its changes" "${n}" "  - #120 Banner: show the model behind a served name"
has "news: an update whose changes were not fetched says so" "${n}" "The list of changes is not recorded: GitHub's compare API gave no answer. Only the two versions are known."
has "news: an older update is shortened" "${n}" "  - ... and 7 more"
hasnt "news: nothing about another version when the record ends at this one" "${n}" "Note: this lets-code is"
sed -i.bak 's/"to": "main-bbbbbbb"/"to": "main-ccccccc"/' "${d}/cfg/lets-code/updates.json"
has "news: a record that ends elsewhere is named as such" "$(session news)" "Note: this lets-code is main-bbbbbbb, not main-ccccccc"

# ---- the command
export XDG_CONFIG_HOME="${d}/cfg" PI_CODING_AGENT_DIR="${d}/pi"
unset LETS_CODE_ABOUT_FACTS LETS_CODE_ABOUT LETS_CODE_ENDPOINTS LETS_CODE_MODEL LETS_CODE_SANDBOX LETS_CODE_GROUNDING LETS_CODE_GIT_GUARD LETS_CODE_MANDATE
printf 'ENDPOINTS="https://llm.example http://10.0.0.2:8000"\nTOKEN="secret-token-x"\nSANDBOX=true\nGROUNDING=false\n' > "${d}/cfg/lets-code/config"
o="$(bash "${src}" about 2>&1)" || { echo "FAIL  lets-code about exits $?"; fail=1; }
has "cli: the version" "${o}" "lets-code dev is the pi coding agent"
has "cli: no session, said so" "${o}" "No session here: this is what a launch would turn on"
has "cli: the configured servers, without the scheme" "${o}" "- configured: llm.example, 10.0.0.2:8000, model discovered from the server"
hasnt "cli: never the token" "${o}" "secret-token-x"
on="$(printf '%s\n' "${o}" | sed -n '/^On (/,/^Off, available/p')"
off="$(printf '%s\n' "${o}" | sed -n '/^Off, available/,/^Decided at launch/p')"
has "cli: SANDBOX=true in the config is on" "${on}" "- sandbox:"
has "cli: GROUNDING=false in the config is off" "${off}" "- grounding guard:"
has "cli: the git guard is off by default" "${off}" "- git guard:"
has "cli: what only a launch decides is named so" "$(printf '%s\n' "${o}" | sed -n '/^Decided at launch/,/^Outside a session/p')" "- image limit:"
has "cli: the environment decides over the config" "$(LETS_CODE_GROUNDING=true bash "${src}" about | sed -n '/^On (/,/^Off, available/p')" "- grounding guard:"
has "cli --new: the record" "$(bash "${src}" about --new)" "- 2026-12-04: main-aaaaaaa -> main-ccccccc (snapshot)"
check "cli: an unknown word is refused" "$(bash "${src}" about nope > /dev/null 2>&1 && echo ran || echo refused)" refused
check "cli: inside a session, the session's facts" "$(LETS_CODE_ABOUT_FACTS='{"facts":"the session facts","news":"n"}' bash "${src}" about)" "the session facts"
exit "${fail}"
