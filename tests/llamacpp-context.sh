#!/usr/bin/env bash
# End to end (#137): against a llama.cpp llama-server, whose /v1/models gives
# the window as meta.n_ctx, a launch registers that window (not the 128000
# default, not meta.n_ctx_train); a CONTEXT pin still wins, and one larger
# than the served window is warned about. Fake server, fake pi.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
lc="${here}/../lets-code"
d="$(mktemp -d "${TMPDIR:-/tmp}/lets-code-llamacpp.XXXXXX")"
srv=""
trap '[ -z "${srv}" ] || kill "${srv}" 2>/dev/null; rm -rf "${d}"' EXIT
fail=0
pdir() { case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) cygpath -u -- "$1" ;; *) printf '%s\n' "$1" ;; esac; }
check() { if [ "$2" = "$3" ]; then echo "ok    $1"; else echo "FAIL  $1: got '$2', want '$3'"; fail=1; fi; }

# the /v1/models answer from the issue (llama-server 1.1.1-dev); no chat endpoint
cat > "${d}/server.py" <<'PY'
import http.server, json
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path != "/v1/models":
            self.send_error(404); return
        body = json.dumps({"object": "list", "data": [{"id": "local-qwen", "object": "model", "owned_by": "llamacpp",
            "meta": {"n_ctx": 331264, "n_ctx_train": 1048576, "n_vocab": 248320}}]}).encode()
        self.send_response(200); self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def do_POST(self):
        self.send_error(404)
    def log_message(self, *a): pass
s = http.server.HTTPServer(("127.0.0.1", 0), H)
print(s.server_address[1], flush=True)
s.serve_forever()
PY
python3 "${d}/server.py" > "${d}/port" &
srv=$!
for _ in $(seq 300); do [ -s "${d}/port" ] && break; sleep 0.1; done
[ -s "${d}/port" ] || { echo "FAIL  the fake server did not start within 30 s"; exit 1; }
url="http://127.0.0.1:$(cat "${d}/port")"

mkdir -p "${d}/bin"
cat > "${d}/bin/pi" <<'SH'
#!/bin/sh
if [ "${1:-}" = "--help" ]; then echo "  --print, -p   Non-interactive mode"; exit 0; fi
echo "args=$*" > "${PI_RECORD}"
SH
chmod +x "${d}/bin/pi"
export PATH="$(pdir "${d}/bin"):${PATH}" XDG_CONFIG_HOME="${d}/config" PI_CODING_AGENT_DIR="${d}/agent" PI_OFFLINE=1 PI_RECORD="${d}/record"
unset LETS_CODE_CONTEXT LETS_CODE_MODEL
mkdir -p "${d}/config/lets-code"
cat > "${d}/config/lets-code/config" <<EOF
ENDPOINTS="${url}"
TOKEN="t"
REASONING="false"
VISION="false"
MEM_GUARD="false"
GIT_GUARD="false"
EOF
cd "${d}"
window() { python3 -c "import json;print(json.load(open('${d}/agent/models.json'))['providers']['lets-code']['models'][0]['contextWindow'])"; }

bash "${lc}" --verbose -p hi > "${d}/a.log" 2>&1 || { cat "${d}/a.log"; echo "FAIL  launch"; exit 1; }
check "discovered: the banner shows meta.n_ctx" "$(grep -c 'context: 331264 ' "${d}/a.log")" 1
check "discovered: registered with meta.n_ctx" "$(window)" 331264
check "discovered: no pin warning" "$(grep -c 'is pinned' "${d}/a.log" || true)" 0

bash "${lc}" --context 1048576 -p hi > "${d}/b.log" 2>&1 || { cat "${d}/b.log"; echo "FAIL  launch --context"; exit 1; }
check "stale pin: still wins" "$(window)" 1048576
check "stale pin: warned, naming the served window" "$(grep -c 'warning: context 1048576 is pinned, but .* 331264-token window' "${d}/b.log")" 1

echo 'CONTEXT="200000"' >> "${d}/config/lets-code/config"
bash "${lc}" -p hi > "${d}/c.log" 2>&1 || { cat "${d}/c.log"; echo "FAIL  launch with a smaller pin"; exit 1; }
check "pin within the window: wins" "$(window)" 200000
check "pin within the window: no warning" "$(grep -c 'is pinned' "${d}/c.log" || true)" 0
exit "${fail}"
