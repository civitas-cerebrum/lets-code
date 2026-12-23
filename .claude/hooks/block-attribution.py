#!/usr/bin/env python3
# PreToolUse hook (Bash), contributor-only (not in the npm package): refuses a
# git commit or a gh pr create/edit/comment/review/merge whose text carries AI
# attribution lines. Exit 2 blocks the call; the message on stderr is shown to
# the model.
#
# It judges only commands that run. A line that merely mentions a commit or a
# signature (a grep for one, git log --grep, an echo, a heredoc written to a
# file) is not refused. On a line that does commit or open a PR, the whole
# message surface is scanned: quoted arguments, variables set on the line and
# heredoc bodies, except the arguments of search commands (grep, rg, git
# log/show/grep, gh ... view/list/search). A line it cannot split is judged by
# the old whole-text patterns.
import json
import re
import shlex
import sys

SIGNATURE = re.compile(r"Co-Authored-By:\s*Claude|Claude-Session:|Generated with \[Claude Code\]|https://claude\.ai/code/", re.I)
LEGACY_RUNS = re.compile(r"\bgit\b.*\bcommit\b|\bgh\b.*\bpr\b", re.S)
HEREDOC = re.compile(r"<<-?[ \t]*(['\"]?)([A-Za-z_][A-Za-z0-9_]*)\1")
ASSIGN = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*=")
OPERATORS = ";&|()\n"
SHELLS = {"bash", "sh", "zsh", "dash", "ksh"}
SEARCHES = {"grep", "egrep", "fgrep", "rg", "ag", "ack"}
GIT_VALUE_OPTS = {"-C", "-c", "--git-dir", "--work-tree", "--namespace"}


def split_heredocs(cmd):
    """The command without heredoc bodies, and the bodies."""
    out, bodies, pending = [], [], []
    lines = cmd.split("\n")
    i = 0
    while i < len(lines):
        out.append(lines[i])
        pending.extend(m.group(2) for m in HEREDOC.finditer(lines[i]))
        i += 1
        while pending:
            delim, body = pending.pop(0), []
            while i < len(lines) and lines[i].lstrip("\t") != delim:
                body.append(lines[i])
                i += 1
            if i >= len(lines):
                raise ValueError("unterminated heredoc")
            i += 1
            bodies.append("\n".join(body))
    return "\n".join(out), bodies


def segments(code):
    """Simple commands as word lists, split on unquoted ; & | ( ) and newlines."""
    lex = shlex.shlex(code, posix=True, punctuation_chars=OPERATORS)
    lex.whitespace = " \t\r"
    lex.whitespace_split = True
    lex.commenters = ""
    seg = []
    for tok in lex:
        if tok and set(tok) <= set(OPERATORS):
            if seg:
                yield seg
            seg = []
        else:
            seg.append(tok)
    if seg:
        yield seg


def program(words):
    w = list(words)
    while w and ASSIGN.match(w[0]):
        w.pop(0)
    while w and w[0] in ("command", "env", "sudo", "nohup", "time", "exec"):
        w.pop(0)
        while w and (w[0].startswith("-") or ASSIGN.match(w[0])):
            w.pop(0)
    if w:
        w[0] = w[0].rsplit("/", 1)[-1]
    return w


def git_sub(args):
    i = 0
    while i < len(args) and args[i].startswith("-"):
        i += 2 if args[i] in GIT_VALUE_OPTS else 1
    return args[i] if i < len(args) else None


def runs_outbound(words):
    w = program(words)
    if not w:
        return False
    if w[0] == "git":
        return git_sub(w[1:]) == "commit"
    if w[0] == "gh":
        return len(w) > 2 and w[1] == "pr" and w[2] in ("create", "edit", "comment", "review", "merge")
    return False


def is_search(words):
    w = program(words)
    if not w:
        return False
    if w[0] in SEARCHES:
        return True
    if w[0] == "git":
        return git_sub(w[1:]) in ("log", "show", "grep", "shortlog", "reflog")
    if w[0] == "gh":
        return (len(w) > 1 and w[1] == "search") or (len(w) > 2 and w[2] in ("view", "list", "search", "diff", "checks", "status"))
    return False


def nested(words):
    """The command string a nested shell runs (sh -c '…', eval …), or None."""
    w = program(words)
    if not w:
        return None
    if w[0] in SHELLS:
        for j, a in enumerate(w[1:], 1):
            if re.match(r"^-[A-Za-z]*c[A-Za-z]*$", a) and j + 1 < len(w):
                return w[j + 1]
        return None
    if w[0] == "eval":
        return " ".join(w[1:])
    return None


def judge(cmd, depth=0):
    """(whether the line runs a commit or PR command, the text such a command could carry)."""
    code, bodies = split_heredocs(cmd)
    runs, surface = False, list(bodies)
    for words in segments(code):
        inner = nested(words)
        if inner is not None and depth < 3:
            r, s = judge(inner, depth + 1)
            runs = runs or r
            surface.append(s)
        if runs_outbound(words):
            runs = True
        if not is_search(words):
            surface.extend(words)
    return runs, "\n".join(surface)


def refused(cmd):
    try:
        runs, surface = judge(cmd)
    except ValueError:
        runs, surface = bool(LEGACY_RUNS.search(cmd)), cmd
    return runs and bool(SIGNATURE.search(surface))


def main():
    try:
        cmd = json.load(sys.stdin).get("tool_input", {}).get("command", "") or ""
    except Exception:
        return 0
    if refused(cmd):
        sys.stderr.write("This repository does not accept AI attribution. Remove the Co-Authored-By / Claude-Session / Generated-with lines and retry.\n")
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
