# About and what's new

```bash
lets-code about         # what lets-code is and what a launch here turns on
lets-code about --new   # what the last updates brought
```

In a session, `/about` prints the facts of that session and `/about new`
(or `/whats-new`) what the last updates brought. No model request is made.

You can also just ask. A prompt about lets-code or the assistant itself
("introduce yourself", "what can you do?", "which guards are on?", "how do I
use the git guard?", "what is new in this version of lets-code?") gets the
same facts as one hidden message of that turn, once per session, and the
model answers from them. The detection is narrow on purpose: "what can this
function do", "what's new in Python 3.13" and "introduce a helper" are work
and get nothing. A phrasing it misses is what `/about` is for.
`ABOUT=false` (or `--no-about`, `LETS_CODE_ABOUT=false`) turns the
prompt-triggered part off; the commands stay.

The facts are built at launch from what the launch decided: lets-code's
version, pi's, the served model and the real model behind that name, the
server's host, the context window, the thinking level, vision, then every
feature that is on and every one that is available but off, one line each
with what it does and how to switch it (slash command, flag or config key).
The lines come from one table in the script, and a test fails when a
feature has none. Outside a session nothing is probed: `lets-code about`
lists what the config and environment would turn on, and names what only a
launch decides.

What's new comes from a record `lets-code update` writes after it replaced
the script, in `~/.config/lets-code/updates.json`: the previous version, the
new one, the date and the changes between them. For `update --snapshot`
these are the titles of the pull requests merged between the two commits
(GitHub's compare API, no token), for a release the changelog's sections
down to the previous version. When the list cannot be fetched (offline, a
rate limit, a previous version that names no commit) the record keeps the
two versions and the reason, and that is what you are told; nothing is made
up. The last five updates are kept. The record starts with the first update
made by a version that has this feature.

`LETS_CODE_ABOUT_LOG=<file>` appends one JSON line per prompt (what was
asked for and what was given, never the prompt's words), to see why the
facts did or did not go in.
