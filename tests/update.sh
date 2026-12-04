#!/usr/bin/env bash
# `lets-code update`: a copied script is replaced by the npm release (checked
# against the registry's sha512) or by main's file (--snapshot), stamped with
# its version; a symlink keeps pointing at it; a bad download, a checksum
# mismatch, a missing release and a git checkout leave everything as it was;
# an npm install is handed to npm. Each update is recorded with its changes
# (merged pull requests between two commits, or the changelog's section) for
# `lets-code about --new`; a list that cannot be fetched is recorded as that.
# Runs against a fake registry and GitHub.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
src="${here}/../lets-code"
d="$(mktemp -d "${TMPDIR:-/tmp}/lets-code-update.XXXXXX")"
srv=""
trap '[ -z "${srv}" ] || kill "${srv}" 2>/dev/null; rm -rf "${d}"' EXIT
fail=0
# the update record goes to the config directory: a scratch one
export XDG_CONFIG_HOME="${d}/cfg"
rec="${d}/cfg/lets-code/updates.json"
# pdir <dir>: the dir as a PATH entry (on Windows Git Bash's /c/x form: the
# C: of a C:/x path would split PATH)
pdir() { case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) cygpath -u -- "$1" ;; *) printf '%s\n' "$1" ;; esac; }
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) win=true ;; *) win=false ;; esac
check() { if [ "$2" = "$3" ]; then echo "ok    $1"; else echo "FAIL  $1: got '$2', want '$3'"; fail=1; fi; }

# what the fake servers hand out: this checkout's script, marked
mkdir -p "${d}/www/package"
sed 's/^LETS_CODE_VERSION=.*/LETS_CODE_VERSION="from-download"/' "${src}" > "${d}/www/package/lets-code"
echo "# marker: downloaded" >> "${d}/www/package/lets-code"
(cd "${d}/www" && tar -czf pkg.tgz package/lets-code)
sha="0123456789abcdef0123456789abcdef01234567"

cat > "${d}/server.py" <<'PY'
import base64, hashlib, http.server, json, os, sys
root = sys.argv[1]
class H(http.server.BaseHTTPRequestHandler):
    def send(self, code, body, ctype="application/json"):
        self.send_response(code); self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def do_GET(self):
        mode = open(os.path.join(root, "mode")).read().strip()
        host = "http://%s:%d" % self.server.server_address
        tgz = open(os.path.join(root, "pkg.tgz"), "rb").read()
        # (in any case: Windows' curl sends the %2f as %2F)
        if self.path.lower() == "/@civitas-cerebrum%2flets-code/latest":
            if mode == "no-release": return self.send(404, b"{}")
            digest = hashlib.sha512(tgz if mode != "bad-sum" else b"other").digest()
            return self.send(200, json.dumps({"version": "9.9.9", "dist": {"tarball": host + "/pkg.tgz",
                "integrity": "sha512-" + base64.b64encode(digest).decode()}}).encode())
        if self.path == "/pkg.tgz": return self.send(200, tgz, "application/octet-stream")
        if self.path == "/repos/civitas-cerebrum/lets-code/commits/main":
            return self.send(200, json.dumps({"sha": open(os.path.join(root, "sha")).read().strip()}).encode())
        if self.path.startswith("/repos/civitas-cerebrum/lets-code/compare/"):
            if mode == "no-compare": return self.send(403, b'{"message":"API rate limit exceeded"}')
            merge = lambda n, t: {"parents": [{}, {}], "commit": {"message": "Merge pull request #%d from civitas-cerebrum/b%d\n\n%s" % (n, n, t)}}
            return self.send(200, json.dumps({"status": "ahead", "commits": [
                {"parents": [{}], "commit": {"message": "work on the banner"}}, merge(120, "Banner: show the real model"),
                {"parents": [{}, {}], "commit": {"message": "Merge remote-tracking branch 'origin/main' into x"}},
                {"parents": [{}], "commit": {"message": "Loop guard: earlier (#118)\n\nbody"}}, merge(121, "About: lets-code introduces itself")]}).encode())
        if self.path.startswith("/civitas-cerebrum/lets-code/") and self.path.endswith("/CHANGELOG.md"):
            if mode == "no-changelog" or "/v9.9.9/" in self.path: return self.send(404, b"")   # no tag: main's file
            return self.send(200, b"# Changelog\n\n## 9.9.9 (2026-12-04)\n\nIntro.\n\n- about: lets-code introduces\n  itself\n- update: records what changed\n\n## 9.9.8\n\n- an older change\n\n## 9.9.7\n\n- older still\n", "text/plain")
        if self.path.startswith("/civitas-cerebrum/lets-code/") and self.path.endswith("/lets-code"):
            if mode == "garbage": return self.send(200, b"<html>not a script</html>", "text/html")
            return self.send(200, open(os.path.join(root, "package", "lets-code"), "rb").read(), "text/plain")
        self.send(404, b"{}")
    def log_message(self, *a): pass
s = http.server.HTTPServer(("127.0.0.1", 0), H)
print(s.server_address[1], flush=True)
s.serve_forever()
PY
echo ok > "${d}/www/mode"; echo "${sha}" > "${d}/www/sha"
python3 "${d}/server.py" "${d}/www" > "${d}/port" &
srv=$!
for _ in $(seq 300); do [ -s "${d}/port" ] && break; sleep 0.1; done
[ -s "${d}/port" ] || { echo "FAIL  the fake server did not start within 30 s"; exit 1; }
url="http://127.0.0.1:$(cat "${d}/port")"
export LETS_CODE_UPDATE_REGISTRY="${url}" LETS_CODE_UPDATE_GITHUB_API="${url}" LETS_CODE_UPDATE_GITHUB_RAW="${url}"
mode() { echo "$1" > "${d}/www/mode"; }
fresh() { mkdir -p "${d}/bin"; cp "${src}" "${d}/bin/lets-code"; chmod 755 "${d}/bin/lets-code"; }
ver() { bash "${d}/bin/lets-code" --version; }

# release, into a copied script
fresh
check "starts as dev" "$(ver)" "lets-code dev"
bash "${d}/bin/lets-code" update > "${d}/out" 2>&1 || { cat "${d}/out"; echo "FAIL  update"; exit 1; }
check "release: replaced and stamped" "$(ver)" "lets-code 9.9.9"
check "release: downloaded file" "$(tail -n 1 "${d}/bin/lets-code")" "# marker: downloaded"
check "release: still executable" "$(test -x "${d}/bin/lets-code" && echo yes)" yes
check "release: nothing left behind" "$(ls -A "${d}/bin")" "lets-code"
check "release: second run is a no-op" "$(bash "${d}/bin/lets-code" update 2>&1 | grep -c 'already up to date')" 1
check "upgrade is update under another name" "$(bash "${d}/bin/lets-code" upgrade 2>&1 | grep -c 'already up to date')" 1
check "upgrade with an unknown word: the usage, no launch" "$(bash "${d}/bin/lets-code" upgrade --now 2>&1 | grep -c 'usage: lets-code update')" 1

# snapshot, through a symlink (on Windows the script itself: Git Bash's
# ln -s makes a copy, which update would replace instead)
fresh
if [ "${win}" = true ]; then link="${d}/bin/lets-code"; else ln -s "${d}/bin/lets-code" "${d}/link"; link="${d}/link"; fi
bash "${link}" update --snapshot > "${d}/out" 2>&1 || { cat "${d}/out"; echo "FAIL  update --snapshot"; exit 1; }
check "snapshot: stamped with the commit" "$(ver)" "lets-code main-0123456"
if [ "${win}" = true ]; then
    echo "skip  snapshot: symlink kept: skipped on Windows: ln -s copies in Git Bash (no symlink to keep)"
else
    check "snapshot: symlink kept" "$(test -L "${d}/link" && echo yes)" yes
fi
check "snapshot: second run is a no-op" "$(bash "${link}" update --snapshot 2>&1 | grep -c 'already up to date')" 1
echo "fedcba9876543210fedcba9876543210fedcba98" > "${d}/www/sha"
bash "${link}" update --snapshot > /dev/null 2>&1
check "snapshot: a new commit updates" "$(ver)" "lets-code main-fedcba9"

# refusals leave the script alone
for m in bad-sum garbage no-release; do
    fresh; mode "${m}"
    case "${m}" in garbage) args="--snapshot" ;; *) args="" ;; esac
    bash "${d}/bin/lets-code" update ${args} > "${d}/out" 2>&1 && r=ran || r=refused
    check "${m}: refused" "${r}" refused
    check "${m}: script unchanged" "$(cmp -s "${src}" "${d}/bin/lets-code" && echo same)" same
done
check "no release: points at --snapshot" "$(grep -c -- '--snapshot' "${d}/out")" 1
mode ok

# a git checkout is left to git
mkdir -p "${d}/repo/.git"; cp "${src}" "${d}/repo/lets-code"; echo '{}' > "${d}/repo/package.json"
check "checkout: refused" "$(bash "${d}/repo/lets-code" update > /dev/null 2>&1 && echo ran || echo refused)" refused

# an npm install is handed to npm
mkdir -p "${d}/npm/lib/node_modules/@civitas-cerebrum/lets-code" "${d}/fakebin"
cp "${src}" "${d}/npm/lib/node_modules/@civitas-cerebrum/lets-code/lets-code"
printf '#!/bin/sh\necho "$*" > "%s/npm-args"\n' "${d}" > "${d}/fakebin/npm"; chmod +x "${d}/fakebin/npm"
PATH="$(pdir "${d}/fakebin"):${PATH}" bash "${d}/npm/lib/node_modules/@civitas-cerebrum/lets-code/lets-code" update > /dev/null 2>&1
# (on Windows npm is allowed the package's postinstall, which points npm's
# .cmd/.ps1 shims at Git Bash)
allow=""; [ "${win}" = false ] || allow="--allow-scripts=@civitas-cerebrum/lets-code "
check "npm: release" "$(cat "${d}/npm-args")" "install -g ${allow}@civitas-cerebrum/lets-code@latest"
PATH="$(pdir "${d}/fakebin"):${PATH}" bash "${d}/npm/lib/node_modules/@civitas-cerebrum/lets-code/lets-code" update --snapshot > /dev/null 2>&1
check "npm: snapshot" "$(cat "${d}/npm-args")" "install -g ${allow}github:civitas-cerebrum/lets-code"

# ---- the update record
# field <n> <key>: a field of the n-th recorded update (0 = the newest)
field() { python3 -c 'import json, sys
u = json.load(open(sys.argv[1]))["updates"]
v = u[int(sys.argv[2])].get(sys.argv[3]) if len(u) > int(sys.argv[2]) else None
print(" | ".join(v) if isinstance(v, list) else "" if v is None else v)' "${rec}" "$1" "$2"; }
count() { python3 -c 'import json, sys; print(len(json.load(open(sys.argv[1]))["updates"]))' "${rec}"; }
stamp() { sed -i.bak "s/^LETS_CODE_VERSION=.*/LETS_CODE_VERSION=\"$1\"/" "${d}/bin/lets-code"; rm -f "${d}/bin/lets-code.bak"; }
rm -f "${rec}"; fresh; mode ok
bash "${d}/bin/lets-code" update > "${d}/out" 2>&1
check "record: release, the two versions" "$(field 0 from) -> $(field 0 to) ($(field 0 mode))" "dev -> 9.9.9 (release)"
check "record: release, the changelog's section for it (continuation lines joined)" "$(field 0 changes)" "about: lets-code introduces itself | update: records what changed"
check "record: release, the source" "$(field 0 source)" "the changelog"
check "record: the update points at about --new" "$(grep -c 'lets-code about --new' "${d}/out")" 1
fresh; stamp 9.9.7
bash "${d}/bin/lets-code" update > /dev/null 2>&1
check "record: release, every section down to the previous version" "$(field 0 changes)" "about: lets-code introduces itself | update: records what changed | an older change"
fresh; mode no-changelog
bash "${d}/bin/lets-code" update > "${d}/out" 2>&1
check "record: no changelog reachable: still updated" "$(ver)" "lets-code 9.9.9"
check "record: ... no changes invented" "$(field 0 changes)" ""
check "record: ... and the reason kept" "$(field 0 error | grep -c 'the changelog could not be fetched')" 1
check "record: ... and said at the update" "$(grep -c 'the changes of this update are not recorded' "${d}/out")" 1
mode ok; fresh
echo "0123456789abcdef0123456789abcdef01234567" > "${d}/www/sha"
bash "${d}/bin/lets-code" update --snapshot > /dev/null 2>&1
check "record: snapshot from a version that names no commit" "$(field 0 from) -> $(field 0 to): $(field 0 error | grep -c 'names no commit')" "dev -> main-0123456: 1"
echo "fedcba9876543210fedcba9876543210fedcba98" > "${d}/www/sha"
bash "${d}/bin/lets-code" update --snapshot > /dev/null 2>&1
check "record: snapshot, the merged pull requests between the two commits" "$(field 0 from) -> $(field 0 to): $(field 0 changes)" \
    "main-0123456 -> main-fedcba9: #120 Banner: show the real model | #118 Loop guard: earlier | #121 About: lets-code introduces itself"
check "record: snapshot, the source and no error" "$(field 0 source)$(field 0 error)" "merged pull requests"
mode no-compare
echo "aaaaaaa876543210fedcba9876543210fedcba98" > "${d}/www/sha"
bash "${d}/bin/lets-code" update --snapshot > /dev/null 2>&1
check "record: GitHub refuses: still updated" "$(ver)" "lets-code main-aaaaaaa"
check "record: ... recorded honestly" "$(field 0 from) -> $(field 0 to): [$(field 0 changes)] $(field 0 error | grep -c 'compare API')" "main-fedcba9 -> main-aaaaaaa: [] 1"
has_news="$(bash "${d}/bin/lets-code" about --new)"
check "about --new: the update without its changes" "$(printf '%s\n' "${has_news}" | grep -c 'The list of changes is not recorded: GitHub.s compare API')" 1
check "about --new: the one before with its changes" "$(printf '%s\n' "${has_news}" | grep -c '#121 About: lets-code introduces itself')" 1
mode ok
for s in 1111111 2222222; do
    echo "${s}876543210fedcba9876543210fedcba98" > "${d}/www/sha"
    bash "${d}/bin/lets-code" update --snapshot > /dev/null 2>&1
done
check "record: the last five updates are kept" "$(count)" 5
check "record: newest first" "$(field 0 to), $(field 4 to)" "main-2222222, main-0123456"
printf 'not json' > "${rec}"
echo "3333333876543210fedcba9876543210fedcba98" > "${d}/www/sha"
bash "${d}/bin/lets-code" update --snapshot > /dev/null 2>&1
check "record: an unreadable file is started again" "$(count): $(field 0 to)" "1: main-3333333"

check "unknown option refused" "$(bash "${src}" update --nope > /dev/null 2>&1 && echo ran || echo refused)" refused
exit "${fail}"
