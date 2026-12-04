#!/usr/bin/env bash
# Unit test: the launcher behind "lets-code pi" (pi_write_tab_launcher). pi sets
# its process title, which on macOS overwrites the process arguments, and a
# tab title then shows environment variables (the token among them). The
# launcher keeps the title assignment from doing that, goes back to the
# folder lets-code was started in and gives pi its options.
set -eu
# macOS only in use (pi_tab_exec); the launcher is plain node, but a Git Bash path is not one node on Windows can import
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) echo "ok    skipped on Windows (the launcher is used on macOS)"; exit 0 ;; esac
here="$(cd "$(dirname "$0")" && pwd)"
eval "$(sed -n '/^pi_write_tab_launcher() {/,/^}/p' "${here}/../lets-code")"
fail=0
check() { if [ "$2" = "$3" ]; then echo "ok    $1"; else echo "FAIL  $1: got $2, want $3"; fail=1; fi; }
d="$(mktemp -d)"; trap 'rm -rf "$d"' EXIT
mkdir -p "$d/launch" "$d/project"
pi_write_tab_launcher "$d/launch"
check "the launcher is written as <dir>/pi" "$([ -f "$d/launch/pi" ] && echo yes)" yes
check "no temp file is left" "$(ls "$d/launch" | tr '\n' ' ')" "pi "
# a stand-in for pi's entry: sets its title as pi does, then says what it sees
cat > "$d/entry.mjs" <<'JS'
process.title = "pi";
console.log(JSON.stringify({ title: process.title, argv: process.argv.slice(2), entry: process.argv[1], cwd: process.cwd(), pwd: process.env.PWD,
	left: ["LETS_CODE_LAUNCH_CWD", "LETS_CODE_LAUNCH_PI", "LETS_CODE_LAUNCH_ARGV"].filter((k) => k in process.env) }));
JS
project="$(cd "$d/project" && pwd -P)"
out="$(cd "$d/launch" && LETS_CODE_LAUNCH_CWD="${project}" LETS_CODE_LAUNCH_PI="$d/entry.mjs" LETS_CODE_LAUNCH_ARGV='["--provider","lets-code","--model","m 1","-p","say \"hi\""]' node pi)"
j() { printf '%s' "${out}" | python3 -c "import json,sys;d=json.load(sys.stdin);print($1)"; }
check "pi's title assignment does nothing" "$(j 'd["title"]')" "lets-code"
check "pi gets its options, spaces and quotes kept" "$(j 'json.dumps(d["argv"])')" '["--provider", "lets-code", "--model", "m 1", "-p", "say \"hi\""]'
check "argv[1] is pi's entry" "$(j 'd["entry"]')" "$d/entry.mjs"
check "back in the folder lets-code was started in" "$(j 'd["cwd"]')" "${project}"
check "PWD says so too" "$(j 'd["pwd"]')" "${project}"
check "the launcher's own variables are gone" "$(j 'd["left"]')" "[]"
check "no entry: an error, not a hang" "$(cd "$d/launch" && node pi 2>&1 >/dev/null | grep -c 'no pi to start'; true)" 1
exit $fail
