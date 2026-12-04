# Install

lets-code is one bash script, published to npm as `@civitas-cerebrum/lets-code`.

## Quick start

```bash
npx @civitas-cerebrum/lets-code setup   # endpoints, token, optional CA; installs pi if missing, and the lets-code command
lets-code                               # go
```

Later, the latest release: `npx @civitas-cerebrum/lets-code@latest update`,
or `lets-code update`. Both update the `lets-code` command you run, wherever
it is installed (see [Updating](updating.md#updating)).

Only the command, no questions: `npx @civitas-cerebrum/lets-code install`
copies this release to `~/.local/bin/lets-code` (over the `lets-code` your
PATH already has, when there is one; `--dir <path>` or `--system` for
another place), prints the PATH line when the directory is not on PATH, and
edits no shell profile. Then `lets-code setup`. A bare
`npx @civitas-cerebrum/lets-code` launches without installing anything.

Without npm, the script is one file:

```bash
mkdir -p ~/.local/bin
curl -fsSL https://raw.githubusercontent.com/civitas-cerebrum/lets-code/main/lets-code -o ~/.local/bin/lets-code
chmod +x ~/.local/bin/lets-code
lets-code setup
```

No server, but a Claude subscription? With Claude Code installed and signed in
on the machine, `lets-code --claude` needs no `lets-code setup` and no token (see [Claude](models.md#claude-claude-code-subscription)).

`setup` keeps to the essentials. `setup full` also turns on the optional
features (modes, sandbox, MCP import, the full footer); `setup
granular` asks about each one. Flags lets-code does not know are passed
to pi, so `lets-code -p "..."` and the rest of pi's options work as they are.

Needs `bash` 3.2+, `curl`, `python3`; `node`/`npm` only if it installs pi
for you. Linux, macOS and Windows (the test suite runs on all three in CI).
Termux on Android runs it too, against a server on the LAN or on Claude, and
is where the `termux-device` expert lives; it is verified by hand, not in CI.

## Windows

lets-code runs in Git Bash, the bash pi itself uses on Windows; pi, node,
python and git stay native Windows programs. Install the three it needs and
lets-code from npm, then run it from PowerShell, cmd, Windows Terminal or
Git Bash alike:

```powershell
winget install Git.Git OpenJS.NodeJS.LTS Python.Python.3.13
# open a new terminal, then:
npm install -g --allow-scripts=@civitas-cerebrum/lets-code @civitas-cerebrum/lets-code
lets-code setup
```

On Windows the command is always npm's (its `.cmd` and `.ps1` shims are what
cmd and PowerShell run), so `install`, `setup` and an update from npx run
that `npm install -g` for the version at hand instead of copying a script.
From Git Bash, `npx @civitas-cerebrum/lets-code setup` and
`npx @civitas-cerebrum/lets-code@latest update` work as on Linux and macOS;
from cmd or PowerShell use the two lines above and `lets-code update`, since
npx's own shim there runs whatever `bash` is on PATH.

`--allow-scripts` lets the package's postinstall point npm's `lets-code.cmd`
and `lets-code.ps1` at a small launcher that finds Git Bash (pi's
`shellPath` setting, then Git for Windows, then a `bash.exe` on PATH that is
not WSL's). npm 12 runs no install scripts without it; if they were skipped,
run `lets-code` once from Git Bash and it puts the shims right itself. A
`python3` that is only the Microsoft Store stub is passed over for the real
interpreter (`python` or `py -3`), for lets-code and for what pi runs.

What differs on Windows:

- **sandbox**: not available (it confines with macOS Seatbelt or Linux
  bubblewrap); the launch says so and bash commands run unconfined. Run
  lets-code inside WSL for a sandbox.
- **memory guard**: the RAM watcher and the guard work as elsewhere, the
  process sizes from PowerShell's process list every 3 s (only while over
  80 % is used), kills with `taskkill /T`. The sweep of abandoned processes
  is Linux-only: Windows shows no other process's environment.
- **git guard** also reads `cmd /c` and PowerShell commands (`rd /s`,
  `Remove-Item -Recurse`, `Set-Content` ...) and Git Bash paths (`/c/...`).
- the TUI needs a real console: Windows Terminal, PowerShell, cmd, or Git
  Bash's mintty with ConPTY (the default in current Git for Windows); under an
  old mintty lets-code runs pi through `winpty` when it is installed.

## Termux (Android)

Install as on Linux, inside Termux. What the phone adds, the tiers and their setup are in
[Termux device expert](experts.md#termux-device-expert); using a desktop's Claude from the phone is in
[Using another machine's sidecar](models.md#using-another-machines-sidecar).
