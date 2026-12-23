#!/usr/bin/env python3
# Tests for block-attribution.py: python3 .claude/hooks/test_block_attribution.py
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

sys.dont_write_bytecode = True

HERE = os.path.dirname(os.path.abspath(__file__))
HOOK = os.path.join(HERE, "block-attribution.py")
spec = importlib.util.spec_from_file_location("block_attribution", HOOK)
hook = importlib.util.module_from_spec(spec)
spec.loader.exec_module(hook)

SIG = "Co-Authored-By: Claude <noreply@anthropic.com>"
FOOTER = "Generated with [Claude Code](https://claude.ai/code/)"

REFUSED = [
    f"git commit -m 'fix: x' -m '{SIG}'",
    f'git commit -m "$(cat <<\'EOF\'\nfix: x\n\n{SIG}\nEOF\n)"',
    f"git commit -F - <<EOF\nfix: x\n\n{FOOTER}\nEOF",
    f'MSG="{FOOTER}"; git commit -m "$MSG"',
    f"git -C repo commit -am 'x\n\n{SIG}'",
    f"grep -q x f && git commit -m 'fix' -m '{SIG}'",
    f"gh pr create --title x --body '{FOOTER}'",
    f"gh pr edit 3 --body 'Claude-Session: abc'",
    f"gh pr merge 3 --squash --body '{SIG}'",
    f"bash -c \"git commit -m 'x' -m '{SIG}'\"",
    f"git commit -m 'x {SIG}",  # unbalanced quote
    # Behind a keyword, a wrapper or a shell.
    f"if true; then git commit -m '{SIG}'; fi",
    f"for r in a b; do git -C $r commit -m '{SIG}'; done",
    f"! git commit -m '{SIG}'",
    f"timeout 60 git commit -m '{SIG}'",
    f"git -c user.name=x commit -m '{SIG}'",
    f"gh -R o/r pr create --title x --body '{SIG}'",
    f"echo \"git commit -m '{SIG}'\" | sh",
    f"echo \"$(git commit -m '{SIG}')\"",
    f"X=$(git commit -m '{SIG}')",
    f"bash <<'EOF'\ngit commit -m '{SIG}'\nEOF",
    f"cat > r.sh <<'EOF'\ngit commit -m '{SIG}'\nEOF\nbash r.sh",
    f"cat <<EOF\n$(git commit -m '{SIG}')\nEOF",
    f"python3 -c \"run('git commit -m {SIG}')\"",  # a program text can run what it names
    # Printed by a search into the message.
    f"git log -1 --format='fix: x%n%n{SIG}' | git commit -F -",
    f"git log -1 --format='fix: x%n%n{SIG}' > m.txt; git commit -F m.txt",
    f"grep -h '{SIG}'>m.txt; git commit -F m.txt",
    f"rg --passthru ZZZ -r '{SIG}' m.txt | git commit -F -",
    f"gh pr view 1 --json body --jq '.body + \"{SIG}\"' | gh pr create --title x --body-file -",
    f"grep -h '{SIG}' notes.txt | cat | git commit -F -",
    f"(grep -h '{SIG}' notes.txt) | git commit -F -",
    f"(grep -h '{SIG}' notes.txt; true) | git commit -F -",
    f"for f in a b; do grep -h '{SIG}' $f; done | git commit -F -",
    f"for f in a b; do grep -h '{SIG}' $f; done > m.txt; git commit -F m.txt",
    f"grep '{SIG}' notes.txt; git commit -m \"$_\"",
    # Every gh pr call that writes text.
    f"gh pr close 3 --comment '{SIG}'",
    f"gh pr reopen 3 --comment '{SIG}'",
    f"gh pr comment 3 --body '{SIG}'",
    f"gh pr review 3 --approve --body '{SIG}'",
]

ALLOWED = [
    f'git log --grep "{SIG}" --oneline',
    f'grep -rln "{FOOTER}" docs && git commit -m "docs: drop the footer"',
    f'git log -1 --format=%B | grep -i "co-authored-by: claude"; git commit -m "fix: x"',
    f'gh pr create --title fix --body ok; rg -n "https://claude.ai/code/" .',
    f'gh pr view 3 --json body | grep "{FOOTER}"',
    f'echo "{SIG}" > notes.txt',
    f"cat > notes.md <<'EOF'\ngit commit -m x\n{SIG}\nEOF",
    f"grep -rn '{SIG}' . 2>/dev/null | head -5; git commit -m 'fix: x'",
    f"echo 'no git commit with {SIG}'",
    f"if grep -q '{SIG}' m.txt; then echo found; fi; git commit -F m.txt",
    f"if ! grep -q '{SIG}' m.txt; then git commit -F m.txt; fi",
    f"for n in 1 2; do gh pr view $n --json body | grep -c '{SIG}'; done",
    f"for n in 1 2; do gh pr view $n --json body | grep -c '{SIG}'; done; git commit -m 'fix: x'",
    "gh pr close 3 --comment 'superseded'",
    "git commit -m 'fix: pair work' -m 'Co-Authored-By: Jane Doe <jane@example.com>'",
    "gh pr list --search 'Claude-Session'",
    "git status",
]


class BlockAttribution(unittest.TestCase):
    def test_refused(self):
        for c in REFUSED:
            with self.subTest(c=c):
                self.assertTrue(hook.refused(c))

    def test_allowed(self):
        for c in ALLOWED:
            with self.subTest(c=c):
                self.assertFalse(hook.refused(c))

    def test_exit_codes(self):
        def run(payload):
            return subprocess.run([sys.executable, HOOK], input=payload, capture_output=True, text=True).returncode
        self.assertEqual(run(json.dumps({"tool_input": {"command": REFUSED[0]}})), 2)
        self.assertEqual(run(json.dumps({"tool_input": {"command": ALLOWED[0]}})), 0)
        self.assertEqual(run("not json"), 0)

    @unittest.skipUnless(shutil.which("sh") and shutil.which("python3"), "needs sh and python3")
    def test_registration(self):
        """A refusal gets through the registered command; a missing file blocks nothing."""
        with open(os.path.join(HERE, "..", "settings.json"), encoding="utf-8") as f:
            entries = json.load(f)["hooks"]["PreToolUse"]
        command = next(h["command"] for e in entries for h in e["hooks"] if "block-attribution.py" in h["command"])

        def run(project, text):
            r = subprocess.run(["sh", "-c", command], input=json.dumps({"tool_input": {"command": text}}), capture_output=True, text=True, env=dict(os.environ, CLAUDE_PROJECT_DIR=project))
            return r.returncode, r.stdout + r.stderr
        root = os.path.dirname(os.path.dirname(HERE))
        code, message = run(root, REFUSED[0])
        self.assertEqual(code, 2)
        self.assertIn("does not accept AI attribution", message)
        self.assertEqual(run(root, "git status"), (0, ""))
        with tempfile.TemporaryDirectory() as elsewhere:
            self.assertEqual(run(elsewhere, REFUSED[0]), (0, ""))


if __name__ == "__main__":
    unittest.main()
