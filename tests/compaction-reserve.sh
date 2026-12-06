#!/usr/bin/env bash
# The compaction reserve lets-code writes into pi's settings: the output cap
# (100 - COMPACT_AT) % of the window (compaction at 80 % by default), at least
# the output cap plus a margin for pi's low estimate (context/6, at most 16k).
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
d="$(mktemp -d "${TMPDIR:-/tmp}/lets-code-reserve.XXXXXX")"
trap 'rm -rf "${d}"' EXIT
python3 - "${here}/../lets-code" > "${d}/fn.sh" <<'PYX'
import sys
s = open(sys.argv[1]).read()
i = s.find("\npi_write_configs() {")
sys.stdout.write(s[i:s.find("\n}\n", i) + 3])
PYX
log() { :; }
log_verbose() { :; }
. "${d}/fn.sh"
fail=0
check() { if [ "$2" = "$3" ]; then echo "ok    $1"; else echo "FAIL  $1: got '$2', want '$3'"; fail=1; fi; }
reserve() {  # reserve <context> <cap> [reasoning] [xhigh level cap]
    PI_AGENT_DIR="${d}/$1-$2-${3:-false}-${4:-}-${AT:-}"; mkdir -p "${PI_AGENT_DIR}"
    XHIGH_LEVEL_CAP="${4:-}" COMPACT_AT="${AT:-}" CLAUDE_URL="" pi_write_configs http://127.0.0.1:1/v1 openai-completions m "$1" "$2" false "${3:-false}" medium >/dev/null 2>&1 || true
    python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["compaction"]["modelOverrides"]["lets-code/m"]["reserveTokens"])' "${PI_AGENT_DIR}/settings.json" 2>/dev/null || echo none
}
check "32k window, 8k cap: the cap plus a sixth of the window" "$(reserve 32768 8192)" 13653
check "128k window, 32k cap: the margin at most 16k" "$(reserve 131072 32768)" 49152
check "1M window: compaction at 80 %, a fifth kept free" "$(reserve 1000000 32000)" 200000
check "620k window, 32k cap: at 80 %" "$(reserve 634880 32768)" 126976
check "COMPACT_AT=90: a tenth kept free" "$(AT=90 reserve 1000000 32000)" 100000
check "COMPACT_AT=90 where the reply needs more: the floor" "$(AT=90 reserve 131072 32768)" 49152
check "COMPACT_AT out of range: clamped to 95" "$(AT=99 reserve 1000000 32000)" 50000
check "8k window, 2k cap: a sixth" "$(reserve 8192 2048)" 3413
check "262k thinking model, 32k cap, xhigh's own 49k cap: reserve for the 49k" "$(reserve 262144 32768 true 49152)" 65536
check "262k thinking model, 49k cap: xhigh fits the model cap, no extra" "$(reserve 262144 49152 true 49152)" 65536
check "thinking off: xhigh's cap is not counted, so 80 % applies" "$(reserve 262144 32768 false 49152)" 52428
claude() { PI_AGENT_DIR="${d}/claude"; mkdir -p "${PI_AGENT_DIR}"; PROVIDER_ID=Anthropic CLAUDE_URL="" pi_write_configs http://127.0.0.1:1/v1 anthropic-messages claude-sonnet 1000000 32000 true true medium >/dev/null 2>&1 || true
    python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["compaction"]["modelOverrides"]["Anthropic/claude-sonnet"]["reserveTokens"])' "${PI_AGENT_DIR}/settings.json" 2>/dev/null || echo none; }
check "Claude: COMPACT_AT does not apply, the reserve as before" "$(claude)" 48384
r=$(reserve 32768 8192)
check "the reserve stays below the window" "$(( r < 32768 ))" 1
exit "${fail}"
