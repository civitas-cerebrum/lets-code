#!/usr/bin/env bash
# `lets-code install` and the npx routes: `npx @civitas-cerebrum/lets-code
# install` makes the script in npx's cache the lets-code command (a copy in
# ~/.local/bin, or over the copied script PATH already has, or through npm
# where npm installed it; a git checkout is refused), `npx ...@latest update`
# gives the installed command the version npx brought and records it for
# `lets-code about --new`, and a launch from npx says once how to keep it.
# A scratch HOME and a PATH with no lets-code of this machine on it; npm is a
# fake that records its arguments; a fake GitHub and /v1/models server.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
src="${here}/../lets-code"
d="$(mktemp -d "${TMPDIR:-/tmp}/lets-code-install.XXXXXX")"
srv=""
trap '[ -z "${srv}" ] || kill "${srv}" 2>/dev/null; rm -rf "${d}"' EXIT
fail=0
pdir() { case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) cygpath -u -- "$1" ;; *) printf '%s\n' "$1" ;; esac; }
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) win=true ;; *) win=false ;; esac
check() { if [ "$2" = "$3" ]; then echo "ok    $1"; else echo "FAIL  $1: got '$2', want '$3'"; fail=1; fi; }
pkg="@civitas-cerebrum/lets-code"

# PATH without any lets-code of this machine: nothing here may find, let
# alone replace, a real one
base=""
old_ifs="${IFS}"; IFS=:
for p in ${PATH}; do
    [ -n "${p}" ] || continue
    [ -e "${p}/lets-code" ] || [ -e "${p}/lets-code.cmd" ] || base="${base:+${base}:}${p}"
done
IFS="${old_ifs}"
PATH="${base}"; export PATH
if command -v lets-code >/dev/null 2>&1; then echo "FAIL  a lets-code is still on the test's PATH: $(command -v lets-code)"; exit 1; fi
export HOME="${d}/home" XDG_CONFIG_HOME="${d}/cfg" PI_CODING_AGENT_DIR="${d}/agent" PI_OFFLINE=1
mkdir -p "${HOME}" "${d}/fakebin"
unset npm_command npm_config_cache LETS_CODE_SUBAGENT_DEPTH LETS_CODE_ABOUT_FACTS LETS_CODE_ENDPOINTS LETS_CODE_MODEL
rec="${d}/cfg/lets-code/updates.json"
field() { python3 -c 'import json, sys
u = json.load(open(sys.argv[1]))["updates"]
v = u[int(sys.argv[2])].get(sys.argv[3]) if len(u) > int(sys.argv[2]) else None
print("" if v is None else v)' "${rec}" "$1" "$2"; }
count() { python3 -c 'import json, sys; print(len(json.load(open(sys.argv[1]))["updates"]))' "${rec}" 2>/dev/null || echo 0; }

# stamp <file> <version>: this checkout's script as that release (what the
# publish workflow does with the release tag)
stamp() { mkdir -p "$(dirname "$1")"; sed "s/^LETS_CODE_VERSION=.*/LETS_CODE_VERSION=\"$2\"/" "${src}" > "$1"; chmod 755 "$1"; }
ver() { if [ -f "$1" ]; then bash "$1" --version; else echo "(no $1)"; fi; }
# what npx runs: the package in <npm cache>/_npx/<hash>/node_modules
npx="${d}/npm-cache/_npx/abc123/node_modules/${pkg}/lets-code"
stamp "${npx}" 0.1.1
# a fake npm: records its arguments, and "installs" by putting the script of
# ${NPM_BRINGS} where the fake global install has it
glob="${d}/npm-global/lib/node_modules/${pkg}/lets-code"
cat > "${d}/fakebin/npm" <<'SH'
#!/bin/sh
echo "$*" > "${NPM_ARGS}"
[ -z "${NPM_BRINGS:-}" ] || cp "${NPM_BRINGS}" "${NPM_TARGET}"
SH
chmod +x "${d}/fakebin/npm"
export NPM_ARGS="${d}/npm-args" NPM_TARGET="${glob}"
fake="$(pdir "${d}/fakebin")"
# a dead address for the changelog: the record says so, and no test waits
export LETS_CODE_UPDATE_REGISTRY="http://127.0.0.1:1" LETS_CODE_UPDATE_GITHUB_API="http://127.0.0.1:1" LETS_CODE_UPDATE_GITHUB_RAW="http://127.0.0.1:1"

if [ "${win}" = true ]; then
    # Windows: the command is npm's (its shims serve cmd, PowerShell and Git
    # Bash): install and update from npx hand this version to npm
    rm -f "${NPM_ARGS}"
    PATH="${fake}:${PATH}" bash "${npx}" install > "${d}/out" 2>&1 || { cat "${d}/out"; echo "FAIL  install"; }
    check "windows: install is npm's, this version" "$(cat "${NPM_ARGS}" 2>/dev/null)" "install -g --allow-scripts=${pkg} ${pkg}@0.1.1"
    check "windows: --dir refused" "$(PATH="${fake}:${PATH}" bash "${npx}" install --dir "${d}/x" > /dev/null 2>&1 && echo ran || echo refused)" refused
    rm -f "${NPM_ARGS}"
    PATH="${fake}:${PATH}" bash "${npx}" update > "${d}/out" 2>&1 || { cat "${d}/out"; echo "FAIL  update"; }
    check "windows: update from npx with nothing installed installs" "$(cat "${NPM_ARGS}" 2>/dev/null)" "install -g --allow-scripts=${pkg} ${pkg}@0.1.1"
    echo "skip  the copied-script cases: skipped on Windows: lets-code is never a copied script there"
    exit "${fail}"
fi

# ---- install, nothing installed
bash "${npx}" install > "${d}/out" 2>&1 || { cat "${d}/out"; echo "FAIL  install"; exit 1; }
bin="${HOME}/.local/bin/lets-code"
check "install: lands in ~/.local/bin" "$(ver "${bin}")" "lets-code 0.1.1"
check "install: executable" "$(test -x "${bin}" && echo yes)" yes
check "install: says where" "$(grep -c "installed ${bin} (0.1.1)" "${d}/out")" 1
check "install: the PATH line when it is not on PATH" "$(grep -c '^    export PATH="\$HOME/.local/bin:\$PATH"$' "${d}/out")" 1
check "install: setup is next with no config" "$(grep -c 'next: lets-code setup' "${d}/out")" 1
check "install: no profile written" "$(ls -A "${HOME}" | tr '\n' ' ')" ".local "
check "install: nothing left behind" "$(ls -A "${HOME}/.local/bin")" "lets-code"

# ---- again, now on PATH and configured: nothing to do, nothing to say
mkdir -p "${d}/cfg/lets-code"; echo 'ENDPOINTS="http://127.0.0.1:1"' > "${d}/cfg/lets-code/config"
ino="$(ls -i "${bin}")"
PATH="${HOME}/.local/bin:${PATH}" bash "${npx}" install > "${d}/out" 2>&1 || { cat "${d}/out"; echo "FAIL  install again"; }
check "again: already installed" "$(grep -c "already installed: .*lets-code (0.1.1)" "${d}/out")" 1
check "again: the file is not rewritten" "$(ls -i "${bin}")" "${ino}"
check "again: no PATH line when it is on PATH" "$(grep -c 'export PATH' "${d}/out")" 0
check "again: no setup line with a config" "$(grep -c 'lets-code setup' "${d}/out")" 0
check "the installed command installing itself" "$(PATH="${HOME}/.local/bin:${PATH}" lets-code install 2>&1 | grep -c 'this is the installed command')" 1
rm -rf "${d}/cfg/lets-code" "${HOME}/.local"

# ---- install over an older copied script elsewhere on PATH: replaced there
stamp "${d}/opt/bin/lets-code" 0.1.0
ln -s "${d}/opt/bin/lets-code" "${d}/fakebin/lets-code"      # found through a symlink
PATH="${fake}:${PATH}" bash "${npx}" install > "${d}/out" 2>&1 || { cat "${d}/out"; echo "FAIL  install over a copy"; }
check "over a copy: replaced in place" "$(ver "${d}/opt/bin/lets-code")" "lets-code 0.1.1"
check "over a copy: old -> new" "$(grep -c 'replaced .*/opt/bin/lets-code: 0.1.0 -> 0.1.1' "${d}/out")" 1
check "over a copy: the symlink is kept" "$(test -L "${d}/fakebin/lets-code" && echo yes)" yes
check "over a copy: no second copy" "$(test -e "${HOME}/.local/bin/lets-code" && echo there || echo none)" none
check "over a copy: no PATH line" "$(grep -c 'export PATH' "${d}/out")" 0
check "over a copy: nothing left behind" "$(ls -A "${d}/opt/bin")" "lets-code"
rm -f "${d}/fakebin/lets-code"

# ---- --dir: there, whatever PATH holds
bash "${npx}" install --dir "${d}/mine" > "${d}/out" 2>&1 || { cat "${d}/out"; echo "FAIL  install --dir"; }
check "--dir: installed there" "$(ver "${d}/mine/lets-code")" "lets-code 0.1.1"
check "--dir: its PATH line" "$(grep -c "export PATH=\".*/mine:\$PATH\"" "${d}/out")" 1
check "an unknown option is refused" "$(bash "${npx}" install --nope > /dev/null 2>&1 && echo ran || echo refused)" refused

# ---- update from npx over an older installed copy
stamp "${d}/opt/bin/lets-code" 0.1.0
opt="$(pdir "${d}/opt/bin")"
PATH="${opt}:${PATH}" bash "${npx}" update > "${d}/out" 2>&1 || { cat "${d}/out"; echo "FAIL  update from npx"; }
check "update: the installed command is replaced" "$(ver "${d}/opt/bin/lets-code")" "lets-code 0.1.1"
check "update: old -> new" "$(grep -c 'updated .*/opt/bin/lets-code: 0.1.0 -> 0.1.1' "${d}/out")" 1
check "update: recorded" "$(field 0 from) -> $(field 0 to) ($(field 0 mode))" "0.1.0 -> 0.1.1 (release)"
check "update: the changes not invented" "$(field 0 changes) $(field 0 error | grep -c 'changelog could not be fetched')" "[] 1"
check "update: about --new knows it" "$(PATH="${opt}:${PATH}" lets-code about --new | grep -c '0.1.0 -> 0.1.1')" 1
check "update: npx's copy untouched" "$(ver "${npx}")" "lets-code 0.1.1"
check "update: no npm" "$(test -e "${NPM_ARGS}" && echo ran || echo none)" none
check "update: nothing left behind" "$(ls -A "${d}/opt/bin")" "lets-code"

# ---- equal versions: nothing rewritten, nothing recorded
ino="$(ls -i "${d}/opt/bin/lets-code")"; n="$(count)"
PATH="${opt}:${PATH}" bash "${npx}" update > "${d}/out" 2>&1 || { cat "${d}/out"; echo "FAIL  update when equal"; }
check "equal: already up to date" "$(grep -c 'already up to date (0.1.1)' "${d}/out")" 1
check "equal: the file is not rewritten" "$(ls -i "${d}/opt/bin/lets-code")" "${ino}"
check "equal: no new record" "$(count)" "${n}"

# ---- update from npx with nothing installed: installs
rm -f "${rec}"
bash "${npx}" update > "${d}/out" 2>&1 || { cat "${d}/out"; echo "FAIL  update with nothing installed"; }
check "nothing installed: update installs" "$(ver "${bin}")" "lets-code 0.1.1"
check "nothing installed: says so" "$(grep -c 'no lets-code command is installed yet' "${d}/out")" 1
check "nothing installed: no update recorded" "$(count)" 0
rm -rf "${HOME}/.local"

# ---- npx told by npm's environment, where the path does not say _npx
stamp "${d}/cache2/x/node_modules/${pkg}/lets-code" 0.1.1
stamp "${d}/opt/bin/lets-code" 0.1.0
PATH="${opt}:${PATH}" npm_command=exec npm_config_cache="${d}/cache2" bash "${d}/cache2/x/node_modules/${pkg}/lets-code" update > "${d}/out" 2>&1 || { cat "${d}/out"; echo "FAIL  update, npm_command=exec"; }
check "npm_command=exec in npm's cache: the installed command is updated" "$(ver "${d}/opt/bin/lets-code")" "lets-code 0.1.1"
# ... and without it the same path is an npm install, as before
stamp "${d}/opt/bin/lets-code" 0.1.0
PATH="${fake}:${opt}:${PATH}" bash "${d}/cache2/x/node_modules/${pkg}/lets-code" update > "${d}/out" 2>&1 || true
check "a node_modules that is not npx's: npm updates itself, as before" "$(cat "${NPM_ARGS}")" "install -g ${pkg}@latest"
check "... and the other command is left alone" "$(ver "${d}/opt/bin/lets-code")" "lets-code 0.1.0"
rm -f "${NPM_ARGS}"; rm -rf "${d}/opt"

# ---- an npm global install is the command: npm gets this version
stamp "${glob}" 0.1.0
stamp "${d}/next" 0.1.1
mkdir -p "${d}/npm-global/bin"; ln -s "${glob}" "${d}/npm-global/bin/lets-code"
gbin="$(pdir "${d}/npm-global/bin")"
rm -f "${rec}"
PATH="${fake}:${gbin}:${PATH}" NPM_BRINGS="${d}/next" bash "${npx}" update > "${d}/out" 2>&1 || { cat "${d}/out"; echo "FAIL  update over an npm install"; }
check "npm install: npm is given this version" "$(cat "${NPM_ARGS}")" "install -g ${pkg}@0.1.1"
check "npm install: old -> new" "$(grep -c 'updated .*/npm-global/bin/lets-code: 0.1.0 -> 0.1.1' "${d}/out")" 1
check "npm install: recorded" "$(field 0 from) -> $(field 0 to)" "0.1.0 -> 0.1.1"
check "npm install: no copy beside it" "$(test -e "${bin}" && echo there || echo none)" none
rm -f "${NPM_ARGS}"
PATH="${fake}:${gbin}:${PATH}" bash "${npx}" update > "${d}/out" 2>&1 || true
check "npm install, equal: already up to date, npm not run" "$(grep -c 'already up to date (0.1.1)' "${d}/out") $(test -e "${NPM_ARGS}" && echo ran || echo none)" "1 none"
stamp "${glob}" 0.1.0
PATH="${fake}:${gbin}:${PATH}" NPM_BRINGS="${d}/next" bash "${npx}" install > "${d}/out" 2>&1 || { cat "${d}/out"; echo "FAIL  install over an npm install"; }
check "npm install: install goes through npm too" "$(cat "${NPM_ARGS}"): $(ver "${glob}")" "install -g ${pkg}@0.1.1: lets-code 0.1.1"
PATH="${fake}:${gbin}:${PATH}" bash "${npx}" update --snapshot > "${d}/out" 2>&1 || true
check "npm install: a snapshot is main, by npm" "$(cat "${NPM_ARGS}")" "install -g github:civitas-cerebrum/lets-code"
rm -f "${NPM_ARGS}"

# ---- a git checkout is the command: left to git
mkdir -p "${d}/repo/.git"; stamp "${d}/repo/lets-code" dev; echo '{}' > "${d}/repo/package.json"
repo="$(pdir "${d}/repo")"
PATH="${repo}:${PATH}" bash "${npx}" update > "${d}/out" 2>&1 && r=ran || r=refused
check "checkout: update refused" "${r}" refused
check "checkout: the message names git pull" "$(grep -c 'is a git checkout — update it with: git -C .*/repo pull' "${d}/out")" 1
check "checkout: install refused" "$(PATH="${repo}:${PATH}" bash "${npx}" install > /dev/null 2>&1 && echo ran || echo refused)" refused
check "checkout: untouched" "$(ver "${d}/repo/lets-code")" "lets-code dev"

# ---- a fake GitHub (main's commit and file) and model server
mkdir -p "${d}/www"
stamp "${d}/www/lets-code" from-main
cat > "${d}/server.py" <<'PY'
import http.server, json, os, sys
root = sys.argv[1]
class H(http.server.BaseHTTPRequestHandler):
    def send(self, code, body, ctype="application/json"):
        self.send_response(code); self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def do_GET(self):
        if self.path == "/v1/models": return self.send(200, json.dumps({"data": [{"id": "served-a", "max_model_len": 65536}]}).encode())
        if self.path == "/repos/civitas-cerebrum/lets-code/commits/main": return self.send(200, json.dumps({"sha": "0123456789abcdef0123456789abcdef01234567"}).encode())
        if self.path == "/civitas-cerebrum/lets-code/0123456789abcdef0123456789abcdef01234567/lets-code":
            return self.send(200, open(os.path.join(root, "lets-code"), "rb").read(), "text/plain")
        self.send(404, b"{}")
    def do_POST(self): self.send(404, b"{}")
    def log_message(self, *a): pass
s = http.server.HTTPServer(("127.0.0.1", 0), H)
print(s.server_address[1], flush=True)
s.serve_forever()
PY
python3 "${d}/server.py" "${d}/www" > "${d}/port" &
srv=$!
for _ in $(seq 300); do [ -s "${d}/port" ] && break; sleep 0.1; done
[ -s "${d}/port" ] || { echo "FAIL  the fake server did not start within 30 s"; exit 1; }
url="http://127.0.0.1:$(cat "${d}/port")"

# ---- update --snapshot from npx: main's file, over the installed command
stamp "${d}/opt/bin/lets-code" 0.1.0
rm -f "${rec}"
PATH="${opt}:${PATH}" LETS_CODE_UPDATE_GITHUB_API="${url}" LETS_CODE_UPDATE_GITHUB_RAW="${url}" bash "${npx}" update --snapshot > "${d}/out" 2>&1 || { cat "${d}/out"; echo "FAIL  update --snapshot from npx"; }
check "snapshot: the installed command gets main" "$(ver "${d}/opt/bin/lets-code")" "lets-code main-0123456"
check "snapshot: recorded from the installed version" "$(field 0 from) -> $(field 0 to) ($(field 0 mode))" "0.1.0 -> main-0123456 (snapshot)"
check "snapshot: npx's copy untouched" "$(ver "${npx}")" "lets-code 0.1.1"
rm -rf "${d}/opt"
LETS_CODE_UPDATE_GITHUB_API="${url}" LETS_CODE_UPDATE_GITHUB_RAW="${url}" bash "${npx}" update --snapshot > "${d}/out" 2>&1 || { cat "${d}/out"; echo "FAIL  update --snapshot with nothing installed"; }
check "snapshot, nothing installed: installed, then main" "$(ver "${bin}")" "lets-code main-0123456"
rm -rf "${HOME}/.local"

# ---- no configuration yet: from npx with no command installed, the command to type is npx's
check "no config, from npx: setup through npx" "$(bash "${npx}" < /dev/null 2>&1 | grep -c "Run:  npx ${pkg} setup ")" 1
stamp "${d}/opt/bin/lets-code" 0.1.0
check "no config, a command installed: lets-code setup" "$(PATH="${opt}:${PATH}" bash "${npx}" < /dev/null 2>&1 | grep -c "Run:  lets-code setup ")" 1
rm -rf "${d}/opt"

# ---- a launch from npx: one line on how to keep it, only while no command is installed
cat > "${d}/fakebin/pi" <<'SH'
#!/bin/sh
if [ "${1:-}" = "--help" ]; then echo "  --print, -p   Non-interactive mode"; exit 0; fi
echo "args=$*" > "${PI_RECORD}"
SH
chmod +x "${d}/fakebin/pi"
export PI_RECORD="${d}/record"
mkdir -p "${d}/cfg/lets-code" "${d}/work"
cat > "${d}/cfg/lets-code/config" <<EOF
ENDPOINTS="${url}"
TOKEN="t"
REASONING="false"
VISION="false"
MEM_GUARD="false"
GIT_GUARD="false"
EOF
hint="to keep lets-code as a command: npx ${pkg} install"
launch() { rm -f "${d}/record"; (cd "${d}/work" && bash "$@" -p hi < /dev/null > "${d}/out" 2> "${d}/err") || true; }
PATH="${fake}:${PATH}" launch "${npx}"
check "launch from npx: pi is started" "$(cat "${d}/record" 2>/dev/null | grep -c -- '-p hi')" 1
check "launch from npx, nothing installed: the hint, once" "$(cat "${d}/out" "${d}/err" | grep -c "${hint}")" 1
check "launch from npx: the hint is not on stdout" "$(grep -c "${hint}" "${d}/out")" 0
stamp "${d}/opt/bin/lets-code" 0.1.0
PATH="${fake}:${opt}:${PATH}" launch "${npx}"
check "launch from npx, a command installed: no hint" "$(cat "${d}/out" "${d}/err" | grep -c "${hint}") $(grep -c -- '-p hi' "${d}/record")" "0 1"
PATH="${fake}:${PATH}" launch "${d}/opt/bin/lets-code"
check "launch of a copied script: no hint" "$(cat "${d}/out" "${d}/err" | grep -c "${hint}") $(grep -c -- '-p hi' "${d}/record")" "0 1"

exit "${fail}"
