#!/usr/bin/env bash
# A session resumed at launch comes back in its own mode, model and thinking
# level unless this command line names one: the launcher tells the extensions
# what the command line named (LETS_CODE_PIN_MODEL, LETS_CODE_PIN_THINKING,
# LETS_CODE_PIN_MODE). The config and LETS_CODE_* settings are defaults and
# pin nothing; an outer session's pins are not inherited. Runs against a fake
# /v1/models server and a fake pi that records its env.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
lc="${here}/../lets-code"
d="$(mktemp -d "${TMPDIR:-/tmp}/lets-code-pins.XXXXXX")"
srv=""
trap '[ -z "${srv}" ] || kill "${srv}" 2>/dev/null; rm -rf "${d}"' EXIT
fail=0
pdir() { case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) cygpath -u -- "$1" ;; *) printf '%s\n' "$1" ;; esac; }
check() { if [ "$2" = "$3" ]; then echo "ok    $1"; else echo "FAIL  $1: got '$2', want '$3'"; fail=1; fi; }

cat > "${d}/server.py" <<'PY'
import http.server, json
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path != "/v1/models":
            self.send_error(404); return
        body = json.dumps({"data": [{"id": "served-a", "max_model_len": 65536}, {"id": "served-b", "max_model_len": 65536}]}).encode()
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
echo "model=${LETS_CODE_PIN_MODEL:-} thinking=${LETS_CODE_PIN_THINKING:-} mode=${LETS_CODE_PIN_MODE:-}" > "${PI_RECORD}"
echo "launch=${LETS_CODE_LAUNCH_MODEL:-} args=$*" > "${PI_RECORD}.args"
SH
chmod +x "${d}/bin/pi"

export PATH="$(pdir "${d}/bin"):${PATH}" XDG_CONFIG_HOME="${d}/config" PI_CODING_AGENT_DIR="${d}/agent" PI_OFFLINE=1 PI_RECORD="${d}/record"
unset LETS_CODE_MODEL LETS_CODE_THINKING LETS_CODE_MODE LETS_CODE_MANDATE LETS_CODE_PIN_MODEL LETS_CODE_PIN_THINKING LETS_CODE_PIN_MODE
mkdir -p "${d}/config/lets-code"
cat > "${d}/config/lets-code/config" <<EOF
ENDPOINTS="${url}"
TOKEN="t"
MODEL="served-a"
THINKING="high"
MODE="plan"
REASONING="true"
VISION="false"
GIT_GUARD="false"
EOF
launch() { rm -f "${d}/record"; (cd "${d}" && bash "${lc}" "$@" -p hi < /dev/null > "${d}/out" 2> "${d}/err") || true; cat "${d}/record" 2>/dev/null || { echo "(pi not started)"; cat "${d}/err" >&2; }; }

check "the config's model, level and mode: no pins" "$(launch -c)" "model= thinking= mode="
check "LETS_CODE_* settings: no pins" "$(LETS_CODE_MODEL=served-b LETS_CODE_THINKING=low LETS_CODE_MODE=auto launch -c)" "model= thinking= mode="
check "--model: pinned" "$(launch -c --model served-b)" "model=1 thinking= mode="
check "--thinking-level: pinned, its level" "$(launch -c --thinking-level low)" "model= thinking=low mode="
check "pi's --thinking: pinned, its level" "$(launch -c --thinking minimal)" "model= thinking=minimal mode="
check "--mandate plan: the mode pinned" "$(launch -c --mandate plan)" "model= thinking= mode=1"
check "--orchestration: the mode pinned" "$(launch -c --orchestration)" "model= thinking= mode=1"
check "--mandate alone (no mode named): not pinned" "$(launch -c --mandate)" "model= thinking= mode="
check "an outer session's pins: not inherited" "$(LETS_CODE_PIN_MODEL=1 LETS_CODE_PIN_THINKING=max LETS_CODE_PIN_MODE=1 launch -c)" "model= thinking= mode="
# a resume with no --model: pi gets no --provider/--model (it opens the
# session with its own), and the launch's model is named for the fallback
args() { launch "$@" >/dev/null; cat "${d}/record.args"; }
check "-c: no --model to pi, the launch's named" "$(args -c)" "launch=lets-code/served-a args=-c -p hi"
check "-r: the same" "$(args -r)" "launch=lets-code/served-a args=-r -p hi"
check "--session <file>: the same" "$(args --session x.jsonl)" "launch=lets-code/served-a args=--session x.jsonl -p hi"
check "-c --model: pi gets the flag's model" "$(args -c --model served-b)" "launch= args=--provider lets-code --model served-b -c -p hi"
check "no resume: pi gets the launch's model, as before" "$(args)" "launch= args=--provider lets-code --model served-a -p hi"
check "an outer session's launch model: not inherited" "$(LETS_CODE_LAUNCH_MODEL=x/y args)" "launch= args=--provider lets-code --model served-a -p hi"
args -c >/dev/null; check "the banner says a resume takes the session's own model" "$(grep -c "resuming: the session's own model if it has one" "${d}/err")" "1"
args >/dev/null; check "not without a resume" "$(grep -c "resuming:" "${d}/err")" "0"
exit "${fail}"
