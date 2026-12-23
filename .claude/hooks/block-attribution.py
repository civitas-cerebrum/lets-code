#!/usr/bin/env python3
# PreToolUse hook (Bash), contributor-only (not in the npm package): refuses a
# git commit or a gh pr create/edit/comment/review/merge/close/reopen whose text
# carries AI attribution lines. Exit 2 blocks the call; the message on stderr is
# shown to the model.
#
# A line that names a commit or PR and carries a signature is refused, unless
# it is proven harmless: every program on it is one this hook knows, and either
# none of them commits or writes a PR, or the signature is only what a search
# (grep, git log --grep ...) looks for, with the search's output going neither
# into a file nor into another program than a reader. Anything else, a shell,
# an unknown wrapper, a group whose output goes on or a line that cannot be
# split, is refused.
#
# Known limits: text sent through gh api, gh issue, git merge -m or git tag -m
# is not checked, and a line of many thousand words is slow to judge.
import json
import re
import shlex
import sys

SIGNATURE = re.compile(r"Co-Authored-By:\s*Claude|Claude-Session:|Generated with \[Claude Code\]|https://claude\.ai/code/", re.I)
NAMES_COMMIT_OR_PR = re.compile(r"\bgit\b.*\bcommit\b|\bgh\b.*\bpr\b", re.S)
HEREDOC = re.compile(r"<<-?[ \t]*(['\"]?)([A-Za-z_][A-Za-z0-9_]*)\1")
ASSIGN = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*=")
OPERATORS = ";&|()\n"
SEARCHES = {"grep", "egrep", "fgrep", "rg"}
READERS = SEARCHES | {"cat", "head", "tail", "wc", "ls", "jq"}
KNOWN = READERS | {"echo", "printf", "cd", "true", "false", "test", "[", "for", "fi", "done"}
LEADS = {"if", "then", "elif", "else", "while", "until", "do", "!"}
GIT_KNOWN = {"add", "branch", "checkout", "commit", "diff", "fetch", "grep", "log", "pull", "push", "reflog", "rev-parse", "shortlog", "show", "status", "switch", "tag"}
PR_WRITES = {"create", "edit", "comment", "review", "merge", "close", "reopen"}
# Options whose value the search prints, so it can reach what comes next.
PRINTED = re.compile(r"^--(format|pretty|jq|template|replace|label|[a-z-]*separator)(=|$)")
PRINTED_SHORT = {"gh": re.compile(r"^-[a-zA-Z]*[qt]"), "rg": re.compile(r"^-[a-zA-Z]*r")}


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
    """[words, piped on] per simple command, split on unquoted ; & | ( ) and newlines."""
    lex = shlex.shlex(code, posix=True, punctuation_chars=OPERATORS)
    lex.whitespace = " \t\r"
    lex.whitespace_split = True
    lex.commenters = ""
    out, words, closed = [], [], False
    for tok in lex:
        if tok and set(tok) <= set(OPERATORS):
            if words:
                out.append([words, False])
                words = []
            if out and re.search(r"(^|[^|])\|([^|]|$)", tok):  # `||` is no pipe
                if closed or ")" in tok or out[-1][0][0] in ("fi", "done"):
                    raise ValueError("the output of a group")
                out[-1][1] = True
            closed = ")" in tok
        else:
            words.append(tok)
            closed = False
    if words:
        out.append([words, False])
    return out


def program(words):
    """The words after the keywords and assignments."""
    i = 0
    while i < len(words) and (words[i] in LEADS or ASSIGN.match(words[i])):
        i += 1
    return words[i:]


def git_sub(w):
    """The git subcommand; None behind any global option but -C and --no-pager."""
    i = 1
    while i < len(w) and w[i].startswith("-"):
        if w[i] not in ("-C", "--no-pager"):
            return None
        i += 2 if w[i] == "-C" else 1
    return w[i] if i < len(w) else None


def is_known(w):
    if not w:
        return True
    if w[0] == "git":
        return git_sub(w) in GIT_KNOWN
    if w[0] == "gh":
        return len(w) > 2 and not w[1].startswith("-") and not w[2].startswith("-")
    return w[0] in KNOWN


def writes_outbound(w):
    if not w:
        return False
    if w[0] == "git":
        return git_sub(w) == "commit"
    return w[0] == "gh" and w[1] == "pr" and w[2] in PR_WRITES


def is_search(w):
    if not w:
        return False
    if w[0] == "git":
        return git_sub(w) in ("log", "show", "grep", "shortlog", "reflog")
    if w[0] == "gh":
        return w[1] == "search" or w[2] in ("view", "list", "search", "diff", "checks", "status")
    return w[0] in SEARCHES


def saves(code):
    """Whether anything on the line is written to a file (an unquoted > to other than /dev/null or a descriptor)."""
    bare = re.sub(r"\\.|'[^']*'|\"(?:\\.|[^\"\\])*\"", "", code, flags=re.S)
    return ">" in re.sub(r">>?\s*(&\d|/dev/null\b)", "", bare)


def message_words(segs, saved):
    """What a commit or PR on the line could carry: every word but what a search only looks for."""
    out, shown = [], False
    for words, piped in reversed(segs):
        w = program(words)
        reads = is_search(w) or (bool(w) and w[0] in READERS)
        shown = reads and not saved and (not piped or shown)
        short = PRINTED_SHORT.get(w[0]) if w else None

        def prints(x):
            return PRINTED.match(x) or (short and short.match(x))
        for i, x in enumerate(words):
            if not (shown and is_search(w)) or prints(x) or (i and prints(words[i - 1])):
                out.append(x)
    return out


def refused(cmd):
    if not (NAMES_COMMIT_OR_PR.search(cmd) and SIGNATURE.search(cmd)):
        return False
    if re.search(r"\$_\b|\$\{_\b", cmd):
        return True  # the last word of the command before
    try:
        code, bodies = split_heredocs(cmd)
        segs = segments(code)
    except ValueError:
        return True
    outbound = False
    for words, _ in segs:
        w = program(words)
        if not is_known(w):
            return True
        if writes_outbound(w):
            outbound = True
        elif any("$(" in x or "`" in x for x in words):
            return True  # a substitution inside a quoted word runs too
    if not outbound:
        # An unquoted heredoc runs its substitutions.
        return any("$(" in b or "`" in b for b in bodies)
    return bool(SIGNATURE.search("\n".join(message_words(segs, saves(code)) + bodies)))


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
