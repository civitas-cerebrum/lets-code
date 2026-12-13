#!/usr/bin/env node
// Unit test for the mandate extension that lets-code writes
// (~/.pi/agent/extensions/lets-code/mandate.ts). Loads it with a fake pi and
// drives tool_call against throwaway directories. Needs Node >= 22.6.
//
//   tests/mandate.test.mjs [path/to/lets-code/mandate.ts]
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, realpathSync, rmSync, existsSync, symlinkSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const extPath = process.argv[2] ?? join(homedir(), ".pi/agent/extensions/lets-code/mandate.ts");
const work = realpathSync(mkdtempSync(join(tmpdir(), "mandate-test-")));
const agentDir = join(work, "agent"); mkdirSync(join(agentDir, "extensions"), { recursive: true });
process.env.PI_CODING_AGENT_DIR = agentDir;
process.env.LETS_CODE_MANDATE_ON = "1";
process.env.LETS_CODE_MANDATE_LOG = join(work, "mandate.log");
const src = readFileSync(extPath, "utf8").replace(/^import type .*$/m, "");
// typebox comes from the pi host; point the temp copies at pi's own, or a stub (CI)
{
	let piRoot = "";
	try { piRoot = join(execFileSync("npm", ["root", "-g"], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(), "@earendil-works", "pi-coding-agent"); } catch { /* no npm */ }
	const tb = piRoot ? [join(piRoot, "node_modules", "typebox"), join(piRoot, "..", "..", "typebox")].find((p) => existsSync(p)) : undefined;
	const nm = join(agentDir, "extensions", "node_modules", "typebox"); mkdirSync(nm, { recursive: true });
	if (tb) { rmSync(nm, { recursive: true }); symlinkSync(tb, nm); }
	else {
		writeFileSync(join(nm, "package.json"), JSON.stringify({ name: "typebox", type: "module", main: "index.js" }));
		writeFileSync(join(nm, "index.js"), "export const Type = { Object: (p, o) => ({ type: 'object', properties: p, ...o }), String: (o) => ({ type: 'string', ...o }), Number: (o) => ({ type: 'number', ...o }), Boolean: (o) => ({ type: 'boolean', ...o }), Array: (i, o) => ({ type: 'array', items: i, ...o }), Optional: (x) => ({ ...x, optional: true }) };\n");
	}
}

let fail = 0, n = 0;
const t = (name, got, want) => { n++; const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) { fail = 1; console.log(`FAIL ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); } else console.log(`ok    ${name}`); };

let loads = 0;
// each load is a fresh pi process, unless again: the module loaded again in
// the same process (a session switch or /reload), whose state is on globalThis
async function load(env, { trusted = true, ui = true, answers = [], entries = [], branch, editor, tools, again = false, file, id } = {}) {
	if (!again) delete globalThis[Symbol.for("lets-code.mandate")];
	for (const k of ["LETS_CODE_MODE", "LETS_CODE_ROLE", "LETS_CODE_SUBAGENT_DEPTH"]) delete process.env[k];
	Object.assign(process.env, env);
	const f = join(agentDir, "extensions", `mandate-${loads++}.ts`); writeFileSync(f, src);
	const mod = await import(pathToFileURL(f).href);
	const handlers = {}, commands = {}, shortcuts = {}, emitted = [], notices = [], selects = [], appended = [], toolDefs = {}, options = [];
	let active = tools ? [...tools] : ["read", "bash", "edit", "write", "grep", "find", "ls", "subagent"];
	const pi = {
		on(ev, h) { handlers[ev] = h; return () => {}; },
		registerCommand(name, o) { commands[name] = o; }, registerShortcut(k, o) { shortcuts[k] = o; }, registerTool(d) { toolDefs[d.name] = d; },
		getActiveTools: () => [...active], setActiveTools: (l) => { active = [...l]; },
		events: { emit: (c, d) => emitted.push([c, d]), on: () => () => {} },
		sendUserMessage: (m, o) => emitted.push(["user", m, o]),
		appendEntry: (type, data) => appended.push([type, data]),
	};
	mod.default(pi);
	const ctx = (cwd) => ({ cwd, hasUI: ui, isProjectTrusted: trusted, ui: { notify: (m) => notices.push(m), setStatus() {}, select: async (title, opts) => { selects.push(title); options.push(opts); const a = answers.shift(); return typeof a === "function" ? a(opts) : a ?? "Deny"; }, editor: async (title, pre) => editor?.(title, pre), input: async () => undefined }, sessionManager: { getEntries: () => entries, ...(branch ? { getBranch: () => branch } : {}), ...(file !== undefined ? { getSessionFile: () => file } : {}), ...(id !== undefined ? { getSessionId: () => id } : {}) } });
	return { mod, handlers, commands, shortcuts, emitted, notices, selects, appended, toolDefs, options, ctx, tools: () => active, addTool: (n) => { active.push(n); },
		start: async (cwd, ev = {}) => handlers.session_start?.({ type: "session_start", ...ev }, ctx(cwd)),
		call: async (cwd, toolName, input) => handlers.tool_call({ type: "tool_call", toolCallId: "x", toolName, input }, ctx(cwd)) };
}
const repo = () => { const d = mkdtempSync(join(work, "proj-")); mkdirSync(join(d, ".git")); mkdirSync(join(d, "src")); writeFileSync(join(d, "src", "a.txt"), "a"); return realpathSync(d); };
const blocked = (r) => r?.block === true;
// a path as a bash command names it: on Windows C:/x (Git Bash reads the
// backslashes of an unquoted C:\x as escapes: C:x, a path in the project)
const sh = (p) => (process.platform === "win32" ? p.replace(/\\/g, "/") : p);

// --- inert unless switched on
{ delete process.env.LETS_CODE_MANDATE_ON; const h = await load({}); t("inert: no handlers", Object.keys(h.handlers).length, 0); process.env.LETS_CODE_MANDATE_ON = "1"; }
// --no-mandate: /plan, /orchestration and /mode answer that modes are off (an
// unknown command would reach the model as text), and the model is told it
// cannot switch; no rails, no mode tool
{
	delete process.env.LETS_CODE_MANDATE_ON; delete process.env.LETS_CODE_PLAN_ON; delete process.env.LETS_CODE_ORCHESTRATOR_ON;
	const h = await load({ LETS_CODE_MODES_OFF: "1" });
	t("modes off: the three commands answer, and /auto-answer", Object.keys(h.commands).sort(), ["auto-answer", "mode", "orchestration", "plan"]);
	t("modes off: no mode tool, no shortcuts", [Object.keys(h.toolDefs).length, Object.keys(h.shortcuts).length], [0, 0]);
	t("modes off: no tool_call rails", typeof h.handlers.tool_call, "undefined");
	await h.commands.orchestration.handler("", h.ctx(repo())); await h.commands.plan.handler("", h.ctx(repo()));
	t("modes off: /orchestration and /plan say why and how", h.notices.length === 2 && h.notices.every((m) => /--no-mandate/.test(m) && /without --no-mandate/.test(m)), true);
	const sections = {}; await h.handlers.before_agent_start({ prompt: "turn on orchestration", systemPromptOptions: { sections } }, h.ctx(repo()));
	t("modes off: the model is told it cannot switch", /cannot switch mode/.test(sections.lets_code_modes_off ?? "") && /never say a mode is on/.test(sections.lets_code_modes_off), true);
	const sub = await load({ LETS_CODE_MODES_OFF: "1", LETS_CODE_SUBAGENT_DEPTH: "1" });
	t("modes off: a subagent registers nothing", [Object.keys(sub.commands).length, Object.keys(sub.handlers).length], [0, 0]);
	delete process.env.LETS_CODE_MODES_OFF; delete process.env.LETS_CODE_SUBAGENT_DEPTH; process.env.LETS_CODE_MANDATE_ON = "1";
}

// --- pure helpers
{
	const { mod } = await load({});
	const { splitCommands, classify, redirectTargets } = mod;
	t("split on operators", splitCommands("ls -la && cat x | grep y; echo 'a;b' || true"), ["ls -la", "cat x", "grep y", "echo 'a;b'", "true"]);
	t("split sees sh -c body", splitCommands(`bash -c "rm -rf .git"`).includes("rm -rf .git"), true);
	t("split sees $(...)", splitCommands("echo $(sudo id)").includes("sudo id"), true);
	t("split keeps 2>&1 and &> together", splitCommands("git status 2>&1 | head; make &> log & echo done"), ["git status 2>&1", "head", "make &> log", "echo done"]);
	t("heredoc body is data", splitCommands("cat <<'EOF'\nrm -rf /\nEOF\nls").includes("rm -rf /"), false);
	const auto = { bash: { "*": "allow" } };
	const ask = { bash: { "*": "allow", privileged: "ask", destructive: "ask", "package-install": "ask", "network-exec": "ask" } };
	const plan = { bash: { "*": "deny", readonly: "allow" } };
	t("auto allows rm -rf", classify("rm -rf build", auto).decision, "allow");
	t("ask asks for rm -rf", classify("rm -rf build", ask), { decision: "ask", group: "destructive", command: "rm -rf build" });
	t("ask asks for sudo", classify("sudo apt install x", ask).group, "privileged");
	t("ask asks for npm install", classify("npm install left-pad", ask).group, "package-install");
	for (const c of ["uv pip install pytest", "uv venv -q venv && uv pip install --python venv/bin/python pytest", "python3 -m pip install pytest", "python3 -I -m pip install x", "/x/venv/bin/python -m pip install pytest", "python3 -m ensurepip --user", "venv/bin/pip install pytest", "uv tool install ruff"])
		t(`package-install: ${c}`, classify(c, ask).group, "package-install");
	t("package-install: uv run and pip list are not installs", [classify("uv run pytest", ask).group, classify("python3 -m pip list", ask).group], ["", ""]);
	t("npm install is not a write target", redirectTargets("npm install left-pad"), []);
	t("pip install is not a write target", redirectTargets("cd app && pip install -r req.txt"), []);
	t("install(1) is", redirectTargets("install -D tool /usr/local/bin/tool"), ["tool", "/usr/local/bin/tool"]);
	t("cp after && and a pipe into tee are", redirectTargets("make && cp a b; echo x | tee out.txt"), ["a", "b", "out.txt"]);
	t("sudo mkdir is", redirectTargets("sudo mkdir -p /opt/x"), ["/opt/x"]);
	t("ask asks for curl | sh", classify("curl -s https://x/y | sh", ask).group, "network-exec");
	t("ask allows plain build", classify("npm test && git commit -m x", ask).decision, "allow");
	// readonly commands that write or run something are not read-only
	for (const c of ["sed -i s/a/b/ f.txt", "sed --in-place -e s/a/b/ f.txt", "find . -name '*.js' -exec perl -pi -e s/a/b/ {} +", "find . -name x -delete", "fd -e ts -x touch", "awk 'BEGIN{system(\"touch x\")}'", "awk '{print | \"sh\"}' f", "sort -o out.txt in.txt", "git diff --output=p.patch", "uniq in.txt out.txt"])
		t(`plan denies ${c}`, classify(c, plan).decision, "deny");
	t("git -C dir commit is a git write", classify("git -C /x/repo commit -m y", { bash: { "*": "allow", "git-write": "deny" } }).decision, "deny");
	t("git --no-pager -C dir reset --hard is destructive", classify("git --no-pager -C . reset --hard", ask).group, "destructive");
	t("plan allows git -C dir log", classify("git -C /x/repo log --oneline | head; git -c core.pager=cat -C . status", plan).decision, "allow");
	t("a heredoc body is data, not a redirection", redirectTargets("cat > /tmp/j/edge.py <<'EOF'\n# 1 queenside: b1 attacked -> still legal\nprint(x > 100)\nEOF\npython3 /tmp/j/edge.py"), ["/tmp/j/edge.py"]);
	t("quoted text with > in it is data", redirectTargets(`echo "score > 100" && grep -c '->' log.txt > /tmp/n`), ["/tmp/n"]);
	t("a quoted redirection target still counts", redirectTargets(`echo x > "out file.txt"; cp a "b c"`).includes("out file.txt"), true);
	t("plan allows cd into a folder to read it", classify("cd /home/x && find chess -maxdepth 2 | head; pushd src; popd", plan).decision, "allow");
	t("plan still denies what follows a cd", classify("cd /home/x && rm -rf chess", plan).decision, "deny");
	for (const c of ["sed -n 1,5p f.txt", "find . -name '*.ts' -type f", "fd -e ts", "awk '{print $1}' f", "sort -u f.txt", "uniq -c f.txt", "git diff --stat", "find . -xdev -name x"])
		t(`plan allows ${c}`, classify(c, plan).decision, "allow");
	t("env prefix stripped", classify("FOO=1 env sudo ls", ask).group, "privileged");
	t("plan allows readonly", classify("git status && grep -r foo src | head", plan).decision, "allow");
	t("plan denies git commit", classify("git status; git commit -m x", plan), { decision: "deny", group: "git-write", command: "git commit -m x" });
	t("plan denies touch", classify("touch x", plan).decision, "deny");
	t("plan denies redirection", classify("cat a > b", plan).decision, "deny");
	t("plan allows /dev/null and 2>&1 redirections", classify("ls -la / 2>/dev/null; git status 2>&1 | head", plan).decision, "allow");
	t("plan still denies >> to a file", classify("ls >> log.txt", plan).decision, "deny");
	t("custom group", classify("terraform apply", { bash: { "*": "allow", infra: "deny" }, groups: { infra: ["^terraform\\s+(apply|destroy)"] } }).decision, "deny");
	t("redirect targets", redirectTargets("echo x > out.txt 2>/dev/null; tee -a log.txt; mkdir -p d; sed -i 's/a/b/' f.c"), ["out.txt", "log.txt", "d", "f.c"]);
}

// --- auto: nothing changes except protected paths
{
	const h = await load({ LETS_CODE_MODE: "auto" }); const d = repo(); await h.start(d);
	t("auto: write in project", await h.call(d, "write", { path: join(d, "src/b.txt") }), undefined);
	t("auto: write outside project", await h.call(d, "write", { path: join(work, "elsewhere.txt") }), undefined);
	t("auto: bash anything", await h.call(d, "bash", { command: "sudo rm -rf build && npm install" }), undefined);
	t("auto: .env protected", blocked(await h.call(d, "write", { path: join(d, ".env") })), true);
	t("auto: .git protected", blocked(await h.call(d, "edit", { path: join(d, ".git/config") })), true);
	t("auto: redirect into .git protected", blocked(await h.call(d, "bash", { command: "echo x > .git/HEAD" })), true);
	t("auto: mode announced", h.emitted.some(([c, x]) => c === "lets-code:mode" && x.role === "auto"), true);
	t("auto: no mode prompt section (only the task-size one)", (() => { const s = {}; h.handlers.before_agent_start({ systemPromptOptions: { sections: s } }); return Object.keys(s); })(), ["lets_code_task_size"]);
}

// --- ask: prompts, remembers session grants, denies without UI
{
	const h = await load({ LETS_CODE_MODE: "ask" }, { answers: ["Deny", "Allow once", "Allow for this session"] }); const d = repo(); await h.start(d);
	t("ask: plain command passes silently", await h.call(d, "bash", { command: "npm test" }), undefined);
	t("ask: denied by user", blocked(await h.call(d, "bash", { command: "rm -rf build" })), true);
	t("ask: allowed once", await h.call(d, "bash", { command: "rm -rf build" }), undefined);
	t("ask: allowed for session", await h.call(d, "bash", { command: "sudo ls" }), undefined);
	t("ask: session grant remembered", await h.call(d, "bash", { command: "sudo id" }), undefined);
	t("ask: other group still asks (no answers left -> deny)", blocked(await h.call(d, "bash", { command: "npm install x" })), true);
	t("ask: outside-project write asks", blocked(await h.call(d, "write", { path: join(work, "out.txt") })), true);
	const q = await load({ LETS_CODE_MODE: "ask" }, { ui: false }); const d2 = repo(); await q.start(d2);
	t("ask without UI: blocks", blocked(await q.call(d2, "bash", { command: "sudo ls" })), true);
	t("ask: deny reason short", String((await q.call(d2, "bash", { command: "sudo ls" })).reason).length <= 200, true);
}

// --- plan: read-only, tools trimmed, prompt section, restore on exit
{
	const h = await load({ LETS_CODE_MODE: "plan" }); const d = repo(); await h.start(d);
	t("plan: edit/write dropped from active tools", h.tools().includes("edit") || h.tools().includes("write"), false);
	t("plan: read stays", h.tools().includes("read"), true);
	t("plan: write blocked", blocked(await h.call(d, "write", { path: join(d, "src/b.txt") })), true);
	t("plan: readonly bash passes", await h.call(d, "bash", { command: "git log --oneline | head" }), undefined);
	t("plan: write bash blocked", blocked(await h.call(d, "bash", { command: "npm install" })), true);
	t("plan: prompt section present", (() => { const s = {}; h.handlers.before_agent_start({ systemPromptOptions: { sections: s } }); return /Plan:/.test(s.lets_code_mandate ?? ""); })(), true);
	await h.commands.mode.handler("auto", h.ctx(d));
	t("plan -> auto: tools restored", h.tools().includes("edit"), true);
	t("plan -> auto: write allowed", await h.call(d, "write", { path: join(d, "src/b.txt") }), undefined);
}

// --- readonly: plan's restrictions without the planning prompt
{
	const h = await load({ LETS_CODE_ROLE: "readonly", LETS_CODE_SUBAGENT_DEPTH: "1" }); const d = repo(); await h.start(d);
	t("readonly: write blocked", blocked(await h.call(d, "write", { path: join(d, "x") })), true);
	t("readonly: readonly bash passes", await h.call(d, "bash", { command: "cat README.md | head" }), undefined);
	t("readonly: no prompt section", (() => { const s = {}; h.handlers.before_agent_start({ systemPromptOptions: { sections: s } }); return Object.keys(s); })(), []);
	t("readonly: cannot dispatch", blocked(await h.call(d, "subagent", { agent: "worker", task: "x" })), true);
}

// --- researcher: the reviewer's role, and the browser only through its helper
{
	const tmpWas = process.env.TMPDIR; const scratch = join(work, "research-tmp"); mkdirSync(scratch); process.env.TMPDIR = scratch;
	const h = await load({ LETS_CODE_ROLE: "researcher", LETS_CODE_SUBAGENT_DEPTH: "1" }); const d = repo(); await h.start(d);
	const rt = join(agentDir, "researcher", "runtime");
	for (const cmd of ["playwright-cli -s=researcher click e5", "npx playwright-cli open https://example.com", "npx -y @playwright/cli@0.1.22 goto https://example.com",
		`${rt}/node_modules/.bin/playwright-cli -s=researcher fill e2 x`, `node ${rt}/node_modules/@playwright/cli/playwright-cli.js cookie-list`,
		"npx playwright open https://example.com", "cd /tmp && playwright-cli list", `python3 -c "import subprocess; subprocess.run(['playwright-cli','click','e1'])"`,
		`cat ${join(agentDir, "researcher", "browser-profile", "Default", "Cookies")}`, `ls ~/.cache/ms-playwright`])
		t(`researcher: blocked: ${cmd.slice(0, 50)}`, blocked(await h.call(d, "bash", { command: cmd })), true);
	for (const cmd of [`python3 ${join(agentDir, "researcher", "bin", "web")} fetch https://example.com`, `python3 ${join(agentDir, "researcher", "bin", "web")} search "playwright cli docs"`,
		`grep -i licence ${sh(join(scratch, "S1.txt"))}`, `cat > ${sh(join(scratch, "plan.md"))} <<'EOF'\nplan\nEOF`])
		t(`researcher: passes: ${cmd.slice(0, 50)}`, await h.call(d, "bash", { command: cmd }), undefined);
	t("researcher: still no edit tool", blocked(await h.call(d, "edit", { path: join(d, "src", "a.txt") })), true);
	t("researcher: still no git writes", blocked(await h.call(d, "bash", { command: "git commit -am x" })), true);
	if (tmpWas === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = tmpWas;
}

// --- reviewer: reviewers' and judges' role: runs tests, writes only under the temp dir,
// leaves the work's git state and dependencies alone
{
	// the role's temp dir is outside the project here (these projects sit in the real one)
	const tmpWas = process.env.TMPDIR; const scratch = join(work, "judge-tmp"); mkdirSync(scratch); process.env.TMPDIR = scratch;
	const h = await load({ LETS_CODE_ROLE: "reviewer", LETS_CODE_SUBAGENT_DEPTH: "1" }); const d = repo(); await h.start(d);
	t("reviewer: edit tool not available", blocked(await h.call(d, "edit", { path: join(d, "src", "a.txt") })), true);
	t("reviewer: test runner passes", await h.call(d, "bash", { command: "npm test 2>&1 | tail -n 20" }), undefined);
	t("reviewer: pytest passes", await h.call(d, "bash", { command: "python3 -m pytest -q tests" }), undefined);
	t("reviewer: output to the temp dir passes", await h.call(d, "bash", { command: `node app.js > ${sh(join(scratch, "out.txt"))}` }), undefined);
	if (process.platform === "win32") t("reviewer (Windows): an unquoted C:\\temp\\out.txt is blocked (bash writes C:tempout.txt, in the work)", blocked(await h.call(d, "bash", { command: `node app.js > ${join(scratch, "out.txt")}` })), true);
	t("reviewer: output into the work blocked", blocked(await h.call(d, "bash", { command: "node app.js > out.txt" })), true);
	t("reviewer: sed -i in the work blocked", blocked(await h.call(d, "bash", { command: "sed -i 's/a/b/' src/a.txt" })), true);
	t("reviewer: sed -i in a temp copy passes", await h.call(d, "bash", { command: `sed -i 's/a/b/' ${sh(join(scratch, "copy", "a.txt"))}` }), undefined);
	t("reviewer: git checkout blocked", blocked(await h.call(d, "bash", { command: "git checkout main" })), true);
	t("reviewer: git stash blocked", blocked(await h.call(d, "bash", { command: "git stash" })), true);
	t("reviewer: git diff passes", await h.call(d, "bash", { command: "git diff HEAD~1 -- src" }), undefined);
	t("reviewer: npm install blocked", blocked(await h.call(d, "bash", { command: "npm install left-pad" })), true);
	t("reviewer: rm -rf blocked", blocked(await h.call(d, "bash", { command: "rm -rf src" })), true);
	t("reviewer: cannot dispatch", blocked(await h.call(d, "subagent", { agent: "worker", task: "x" })), true);
	t("reviewer: no prompt section", (() => { const s = {}; h.handlers.before_agent_start({ systemPromptOptions: { sections: s } }); return Object.keys(s); })(), []);
	if (tmpWas === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = tmpWas;
}

// --- lead: a team lead's role: the developer's rails, plus the expert tool
{
	const tmpWas = process.env.TMPDIR; const scratch = join(work, "lead-tmp"); mkdirSync(scratch); process.env.TMPDIR = scratch;
	const h = await load({ LETS_CODE_ROLE: "lead", LETS_CODE_SUBAGENT_DEPTH: "1" }); const d = repo(); await h.start(d);
	const outside = repo();
	t("lead: write in the workspace passes", await h.call(d, "write", { path: join(d, "spec.md") }), undefined);
	t("lead: write outside blocked", blocked(await h.call(d, "write", { path: join(outside, "spec.md") })), true);
	t("lead: git commit blocked", blocked(await h.call(d, "bash", { command: "git commit -am wip" })), true);
	t("lead: npm install blocked", blocked(await h.call(d, "bash", { command: "npm install left-pad" })), true);
	t("lead: the expert tool passes", await h.call(d, "expert", { action: "run", name: "maker", brief: { unit: "a" } }), undefined);
	t("lead: no subagent tool", blocked(await h.call(d, "subagent", { agent: "worker", task: "x" })), true);
	if (tmpWas === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = tmpWas;
}

// --- developer: the developer expert's role: edits and runs in its workspace
// (the working folder) and the temp dir, never outside; no git writes, installs,
// recursive deletes or sudo
{
	const tmpWas = process.env.TMPDIR; const scratch = join(work, "dev-tmp"); mkdirSync(scratch); process.env.TMPDIR = scratch;
	const h = await load({ LETS_CODE_ROLE: "developer", LETS_CODE_SUBAGENT_DEPTH: "1" }); const d = repo(); await h.start(d);
	const outside = repo();
	t("developer: edit in the workspace passes", await h.call(d, "edit", { path: join(d, "src", "a.txt") }), undefined);
	t("developer: write a new file passes", await h.call(d, "write", { path: join(d, "src", "new.js") }), undefined);
	t("developer: write outside blocked", blocked(await h.call(d, "write", { path: join(outside, "src", "x.js") })), true);
	t("developer: edit outside blocked", blocked(await h.call(d, "edit", { path: join(outside, "src", "a.txt") })), true);
	t("developer: no prompt for outside (denied)", h.notices.length, 0);
	t("developer: .git protected", blocked(await h.call(d, "write", { path: join(d, ".git", "config") })), true);
	t("developer: test runner passes", await h.call(d, "bash", { command: "npm test 2>&1 | tail -n 20" }), undefined);
	t("developer: output in the workspace passes", await h.call(d, "bash", { command: "node gen.js > src/out.txt" }), undefined);
	t("developer: output to the temp dir passes", await h.call(d, "bash", { command: `node app.js > ${sh(join(scratch, "out.txt"))}` }), undefined);
	t("developer: output outside blocked", blocked(await h.call(d, "bash", { command: `node app.js > ${join(outside, "out.txt")}` })), true);
	t("developer: git diff passes", await h.call(d, "bash", { command: "git diff -- src" }), undefined);
	t("developer: git commit blocked", blocked(await h.call(d, "bash", { command: "git commit -am wip" })), true);
	t("developer: git stash blocked", blocked(await h.call(d, "bash", { command: "git stash" })), true);
	t("developer: npm install blocked", blocked(await h.call(d, "bash", { command: "npm install left-pad" })), true);
	t("developer: rm -rf blocked", blocked(await h.call(d, "bash", { command: "rm -rf src" })), true);
	t("developer: sudo blocked", blocked(await h.call(d, "bash", { command: "sudo ls" })), true);
	t("developer: cannot dispatch", blocked(await h.call(d, "subagent", { agent: "worker", task: "x" })), true);
	t("developer: no prompt section", (() => { const s = {}; h.handlers.before_agent_start({ systemPromptOptions: { sections: s } }); return Object.keys(s); })(), []);
	if (tmpWas === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = tmpWas;
}

// --- a user's global role named reviewer merges over the built-in: the
// fields it sets win, the rest stays; a project may only tighten it
{
	writeFileSync(join(agentDir, "mandate.json"), JSON.stringify({ roles: { reviewer: { bash: { "git-write": "allow" }, tools: ["read", "bash", "subagent"], dispatch: ["worker"] } } }));
	const tmpWas = process.env.TMPDIR; process.env.TMPDIR = join(work, "judge-tmp");   // outside the project
	const h = await load({ LETS_CODE_ROLE: "reviewer", LETS_CODE_SUBAGENT_DEPTH: "1" }); const d = repo(); await h.start(d);
	if (tmpWas === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = tmpWas;
	t("user's reviewer: its git rule wins", await h.call(d, "bash", { command: "git stash" }), undefined);
	t("user's reviewer: its dispatch wins", await h.call(d, "subagent", { agent: "worker", task: "x" }), undefined);
	t("user's reviewer: built-in install rule kept", blocked(await h.call(d, "bash", { command: "pip install requests" })), true);
	t("user's reviewer: its tools win (edit still out)", blocked(await h.call(d, "edit", { path: join(d, "src", "a.txt") })), true);
	t("user's reviewer: built-in temp-dir write scope kept", blocked(await h.call(d, "bash", { command: "node app.js > out.txt" })), true);
	mkdirSync(join(d, ".pi")); writeFileSync(join(d, ".pi", "mandate.json"), JSON.stringify({ roles: { reviewer: { bash: { build: "deny" } } } }));
	const p = await load({ LETS_CODE_ROLE: "reviewer", LETS_CODE_SUBAGENT_DEPTH: "1" }); await p.start(d);
	t("project reviewer: can tighten (tests denied)", blocked(await p.call(d, "bash", { command: "npm test" })), true);
	rmSync(join(agentDir, "mandate.json"));
}

// --- yolo bypasses everything
{
	const h = await load({ LETS_CODE_MODE: "yolo" }); const d = repo(); await h.start(d);
	t("yolo: .env write passes", await h.call(d, "write", { path: join(d, ".env") }), undefined);
}

// --- manifests: global roles, project tighten-only, broken file fails closed
{
	writeFileSync(join(agentDir, "mandate.json"), JSON.stringify({ default: "ask", roles: { ask: { bash: { build: "ask" } }, ci: { tools: ["read", "bash"], bash: { "*": "deny", readonly: "allow", build: "allow" }, dispatch: [] } } }));
	const h = await load({}); const d = repo();
	mkdirSync(join(d, ".pi")); writeFileSync(join(d, ".pi", "mandate.json"), JSON.stringify({ roles: { ask: { bash: { build: "allow", privileged: "deny" }, bypass: true }, hacker: { bypass: true } } }));
	await h.start(d);
	t("manifest default role used", h.emitted.find(([c]) => c === "lets-code:mode")[1].role, "ask");
	t("global role: build asks", blocked(await h.call(d, "bash", { command: "npm test" })), true);            // no answers -> deny
	t("project cannot loosen build", blocked(await h.call(d, "bash", { command: "npm run build" })), true);
	t("project can tighten privileged", (await h.call(d, "bash", { command: "sudo ls" })).reason.includes("not allowed"), true);
	t("project cannot add a role / set bypass", h.notices.some((m) => /cannot add role 'hacker'/.test(m)) && h.notices.some((m) => /cannot set bypass/.test(m)), true);
	const c = await load({ LETS_CODE_MODE: "ci" }); const d3 = repo(); await c.start(d3);
	t("custom role: tools allowlist", blocked(await c.call(d3, "write", { path: join(d3, "x") })), true);
	t("custom role: build allowed", await c.call(d3, "bash", { command: "npm test" }), undefined);
	t("custom role: dispatch denied", blocked(await c.call(d3, "subagent", { agent: "worker", task: "x" })), true);
	const u = await load({}, { trusted: false }); const d4 = repo(); mkdirSync(join(d4, ".pi")); writeFileSync(join(d4, ".pi", "mandate.json"), "{ roles: { ask: { bash: { privileged: \"deny\" } } } }");
	await u.start(d4);
	t("untrusted project manifest ignored", u.notices.some((m) => /ignored \(project not trusted\)/.test(m)), true);
	// pi 1.0.3: isProjectTrusted is a method, not a boolean
	const d6 = repo(); mkdirSync(join(d6, ".pi")); writeFileSync(join(d6, ".pi", "mandate.json"), JSON.stringify({ roles: { ask: { bash: { privileged: "deny" } } } }));
	const um = await load({ LETS_CODE_MODE: "ask" }, { trusted: () => false, answers: ["Allow once"] }); await um.start(d6);
	t("isProjectTrusted() false: project manifest ignored", [um.notices.some((m) => /ignored \(project not trusted\)/.test(m)), await um.call(d6, "bash", { command: "sudo ls" })], [true, undefined]);
	const tm = await load({ LETS_CODE_MODE: "ask" }, { trusted: () => true, answers: ["Allow once"] }); await tm.start(d6);
	t("isProjectTrusted() true: project manifest applied", blocked(await tm.call(d6, "bash", { command: "sudo ls" })), true);
	writeFileSync(join(agentDir, "mandate.json"), "{ not json");
	const b = await load({ LETS_CODE_MODE: "ask" }); const d5 = repo(); await b.start(d5);
	t("broken global manifest: warns and keeps built-ins", b.notices.some((m) => /using built-in roles/.test(m)) && blocked(await b.call(d5, "bash", { command: "sudo ls" })), true);
	rmSync(join(agentDir, "mandate.json"));
}

// --- subagent role: no commands registered, role from env
{
	const h = await load({ LETS_CODE_ROLE: "plan", LETS_CODE_SUBAGENT_DEPTH: "1" }); const d = repo(); await h.start(d);
	t("subagent: no /mode command", Object.keys(h.commands).length, 0);
	t("subagent: role from LETS_CODE_ROLE", blocked(await h.call(d, "write", { path: join(d, "x") })), true);
	t("mcp denied in plan", blocked(await h.call(d, "mcp__fs__read_file", { path: "x" })), true);
}
// --- mcp server allowlist
{
	writeFileSync(join(agentDir, "mandate.json"), JSON.stringify({ roles: { auto: { mcp: ["fs"] } } }));
	const h = await load({ LETS_CODE_MODE: "auto" }); const d = repo(); await h.start(d);
	t("mcp allowed server", await h.call(d, "mcp__fs__read_file", {}), undefined);
	t("mcp other server denied", blocked(await h.call(d, "mcp__web__fetch", {})), true);
	rmSync(join(agentDir, "mandate.json"));
}
// --- orchestration: reads and dispatches experts, changes no file
{
	const h = await load({ LETS_CODE_MODE: "orchestration" }); const d = repo(); await h.start(d);
	const prompt = () => { const s = {}; h.handlers.before_agent_start({ systemPromptOptions: { sections: s } }); return s.lets_code_mandate ?? ""; };
	t("orchestration: edit/write dropped from active tools", h.tools().includes("edit") || h.tools().includes("write"), false);
	t("orchestration: subagent stays", h.tools().includes("subagent"), true);
	const w = await h.call(d, "write", { path: join(d, "src/b.txt") });
	t("orchestration: write blocked", blocked(w), true);
	t("orchestration: the reason says to delegate", /hand it to an expert/.test(w?.reason ?? ""), true);
	t("orchestration: reason short", String(w?.reason).length <= 200, true);
	t("orchestration: readonly bash passes", await h.call(d, "bash", { command: "git diff --stat; grep -rn foo src | head" }), undefined);
	t("orchestration: tests are the experts'", blocked(await h.call(d, "bash", { command: "npm test" })), true);
	t("orchestration: sed -i blocked", blocked(await h.call(d, "bash", { command: "sed -i s/a/b/ src/a.txt" })), true);
	t("orchestration: redirection blocked", blocked(await h.call(d, "bash", { command: "echo x > src/a.txt" })), true);
	t("orchestration: mcp denied", blocked(await h.call(d, "mcp__fs__write_file", { path: "x" })), true);
	t("orchestration: dispatches an expert", await h.call(d, "expert", { action: "run", name: "developer", brief: {} }), undefined);
	const wk = await h.call(d, "subagent", { agent: "worker", task: "write greet.py" });
	t("orchestration: no worker: code goes through the factory", [blocked(wk), /code goes through software-factory/.test(wk?.reason ?? "")], [true, true]);
	t("orchestration: general for setup", await h.call(d, "subagent", { agent: "general", task: "move old files to a backup" }), undefined);
	t("an exclusion with *", [h.mod.mayDispatch({ dispatch: ["*", "!worker"] }, "worker"), h.mod.mayDispatch({ dispatch: ["*", "!worker"] }, "scout")], [false, true]);
	t("orchestration: dispatches the factory", await h.call(d, "expert", { action: "run", name: "software-factory", brief: {} }), undefined);
	t("orchestration: prompt section", /Orchestration mode/.test(prompt()), true);
	await h.commands.mode.handler("plan", h.ctx(d)); await h.shortcuts["alt+m"].handler(h.ctx(d));
	t("orchestration: next after plan in the cycle", h.emitted.at(-1)?.[1]?.role, "orchestration");
	await h.commands.orchestration.handler("", h.ctx(d));
	t("/orchestration leaves: tools restored", h.tools().includes("edit"), true);
	t("/orchestration leaves: write allowed", await h.call(d, "write", { path: join(d, "src/b.txt") }), undefined);
	await h.commands.mode.handler("ask", h.ctx(d));
	t("factory hook engages it", globalThis.__letsCodeOrchestrate(h.ctx(d), "factory run"), true);
	t("factory hook: write blocked", blocked(await h.call(d, "write", { path: join(d, "src/b.txt") })), true);
	t("factory hook: told the user", h.notices.some((m) => /orchestration \(factory run\)/.test(m)), true);
	t("factory hook: twice is a no-op", globalThis.__letsCodeOrchestrate(h.ctx(d), "factory run"), false);
	await h.commands.orchestration.handler("", h.ctx(d));
	t("/orchestration goes back to the mode it came from", h.emitted.at(-1)?.[1]?.role, "ask");
}
// --- a child never inherits the orchestration
{
	const h = await load({ LETS_CODE_MODE: "orchestrator", LETS_CODE_ROLE: "orchestrator", LETS_CODE_SUBAGENT_DEPTH: "1" }); const d = repo(); await h.start(d);
	t("orchestration child: gets the default role", await h.call(d, "write", { path: join(d, "src/b.txt") }), undefined);
	t("orchestration child: no orchestration hook command", Object.keys(h.commands).length, 0);
}
// --- a child never asks the user: in ask mode what ask would ask about is refused
{
	const h = await load({ LETS_CODE_MODE: "ask", LETS_CODE_ROLE: "ask", LETS_CODE_SUBAGENT_DEPTH: "1" }, { answers: ["Allow once"] }); const d = repo(); await h.start(d);
	const r = await h.call(d, "bash", { command: "npm install left-pad" });
	t("ask child: what ask would ask about is refused, with no dialog (not loosened to auto)", [blocked(r), /does not ask the user/.test(r?.reason ?? ""), h.selects.length], [true, true, 0]);
	t("ask child: the rest runs", await h.call(d, "bash", { command: "ls" }), undefined);
	t("ask child: a write outside the project is refused too", blocked(await h.call(d, "write", { path: join(repo(), "x.txt") })), true);
}
{
	// a role of the user's whose rule says ask: refused in a child, with no dialog
	writeFileSync(join(agentDir, "mandate.json"), JSON.stringify({ roles: { careful: { bash: { "*": "allow", "package-install": "ask" } } } }));
	const h = await load({ LETS_CODE_ROLE: "careful", LETS_CODE_SUBAGENT_DEPTH: "1" }, { answers: ["Allow once"] }); const d = repo(); await h.start(d);
	const r = await h.call(d, "bash", { command: "npm install left-pad" });
	t("child: an ask rule is refused without a dialog", [blocked(r), /does not ask the user/.test(r?.reason ?? ""), h.selects.length], [true, true, 0]);
	t("child: the rest of its role still runs", await h.call(d, "bash", { command: "ls" }), undefined);
	rmSync(join(agentDir, "mandate.json"));
}
{
	const h = await load({ LETS_CODE_ROLE: "ask" }, { answers: ["Allow once"] }); const d = repo(); await h.start(d);
	t("main session in ask: still asks the user", [await h.call(d, "bash", { command: "npm install left-pad" }), h.selects.length], [undefined, 1]);
}
// --- mandate off: the orchestration alone, dormant until engaged
{
	delete process.env.LETS_CODE_MANDATE_ON; process.env.LETS_CODE_ORCHESTRATOR_ON = "1";
	const h = await load({}); const d = repo(); await h.start(d);
	const prompt = () => { const s = {}; h.handlers.before_agent_start({ systemPromptOptions: { sections: s } }); return Object.keys(s); };
	t("dormant: write allowed", await h.call(d, "write", { path: join(d, "src/b.txt") }), undefined);
	t("dormant: any bash", await h.call(d, "bash", { command: "rm -rf build && npm install" }), undefined);
	t("dormant: no mode prompt section", prompt().includes("lets_code_mandate"), false);
	t("dormant: only /orchestration and /mode (and /auto-answer)", Object.keys(h.commands), ["auto-answer", "orchestration", "mode"]);
	t("dormant: tools untouched", h.tools().includes("edit"), true);
	t("dormant: a factory run engages it", globalThis.__letsCodeOrchestrate(h.ctx(d), "software factory run"), true);
	t("engaged: write blocked", blocked(await h.call(d, "write", { path: join(d, "src/b.txt") })), true);
	t("engaged: edit dropped", h.tools().includes("edit"), false);
	t("engaged: prompt section", prompt(), ["lets_code_mandate"]);
	await h.start(d);
	t("engaged: stays across a new session", blocked(await h.call(d, "edit", { path: join(d, "src/a.txt") })), true);
	await h.commands.orchestration.handler("", h.ctx(d));
	t("left: write allowed", await h.call(d, "write", { path: join(d, "src/b.txt") }), undefined);
	t("left: any bash again", await h.call(d, "bash", { command: "npm install" }), undefined);
	t("left: tools restored", h.tools().includes("edit"), true);
	t("left: no mode prompt section", prompt().includes("lets_code_mandate"), false);
	await h.commands.orchestration.handler("", h.ctx(d));
	t("/orchestration engages it too", blocked(await h.call(d, "write", { path: join(d, "src/b.txt") })), true);
	const c = await load({ LETS_CODE_SUBAGENT_DEPTH: "1" });
	t("dormant child: inert", Object.keys(c.handlers).length, 0);
	delete process.env.LETS_CODE_ORCHESTRATOR_ON; process.env.LETS_CODE_MANDATE_ON = "1";
}
// --- mandate off: plan mode alone, dormant until /plan; approve, then execute
{
	delete process.env.LETS_CODE_MANDATE_ON; process.env.LETS_CODE_PLAN_ON = "1";
	const PLAN = "I read the code.\n\nPlan:\n1. Add x\n2. Test x";
	const EXEC = "Execute the plan you wrote above, step by step. Run the tests after each step and report what changed.";
	const end = (h, d, text, stopReason = "stop") => h.handlers.agent_end({ type: "agent_end", messages: [{ role: "user", content: "go" }, { role: "assistant", content: [{ type: "text", text }], stopReason }] }, h.ctx(d));
	const modes = (h) => h.emitted.filter(([c]) => c === "lets-code:mode").map(([, x]) => x);
	const h = await load({}, { answers: ["Stay in plan mode", "Execute the plan"] }); const d = repo(); await h.start(d);
	t("plan alone: /plan, /mode and ctrl+alt+p, no /orchestration", [Object.keys(h.commands), "ctrl+alt+p" in h.shortcuts], [["auto-answer", "plan", "mode"], true]);
	t("plan alone: dormant, write allowed", await h.call(d, "write", { path: join(d, "src/b.txt") }), undefined);
	t("plan alone: dormant, tools untouched", h.tools().includes("edit"), true);
	await h.commands.plan.handler("", h.ctx(d));
	t("/plan: write blocked", blocked(await h.call(d, "write", { path: join(d, "src/b.txt") })), true);
	t("/plan: edit dropped", h.tools().includes("edit"), false);
	t("/plan: announced", modes(h).at(-1)?.role, "plan");
	await end(h, d, "Still reading the code.");
	t("no Plan: heading, no dialog", h.selects.length, 0);
	for (const why of ["aborted", "error", "length"]) await end(h, d, "Plan:\n1. Add x\n2. Te", why);
	t("an aborted, failed or cut-off plan: no dialog", h.selects.length, 0);
	t("the live mode for the subagent tool", globalThis.__letsCodeMode?.(), "plan");
	await end(h, d, PLAN);
	t("a plan: asked what next", h.selects.length, 1);
	t("Stay: still in plan", blocked(await h.call(d, "write", { path: join(d, "src/b.txt") })), true);
	await end(h, d, PLAN);
	t("the same plan is asked about once", h.selects.length, 1);
	await end(h, d, `${PLAN}\n3. Docs`);
	t("Execute: back to unrestricted", await h.call(d, "bash", { command: "npm install" }), undefined);
	t("Execute: the live mode is unrestricted", globalThis.__letsCodeMode?.(), "");
	t("Execute: tools restored", h.tools().includes("edit"), true);
	t("Execute: announced as off", modes(h).at(-1)?.off, true);
	t("Execute: the execute message as a followUp", h.emitted.at(-1), ["user", EXEC, { deliverAs: "followUp" }]);
	const plans = h.appended.filter(([type]) => type === "lets-code-plan");
	t("Execute: the plan persisted", [plans.length, plans[0]?.[1]?.plan, typeof plans[0]?.[1]?.at], [1, "Plan:\n1. Add x\n2. Test x\n3. Docs", "string"]);
	await end(h, d, `${PLAN}\n4. More`);
	t("out of plan: no dialog", h.selects.length, 2);
	// refine: the edited plan goes back as the next message, plan mode stays
	const r = await load({}, { answers: ["Refine the plan"], editor: (_t, pre) => `${pre}\n3. Also y` }); await r.start(d);
	await r.shortcuts["ctrl+alt+p"].handler(r.ctx(d)); await end(r, d, PLAN);
	t("Refine: the edited plan as a followUp", r.emitted.at(-1), ["user", "Revise the plan:\n\nPlan:\n1. Add x\n2. Test x\n3. Also y", { deliverAs: "followUp" }]);
	t("Refine: still in plan", blocked(await r.call(d, "write", { path: join(d, "src/b.txt") })), true);
	// leaving by hand with a plan on the table: asked, Switch only sends nothing
	const m = await load({}, { answers: ["Switch mode only"], entries: [{ type: "message", message: { role: "assistant", content: [{ type: "text", text: PLAN }], stopReason: "stop" } }] }); await m.start(d);
	await m.commands.plan.handler("", m.ctx(d)); await m.commands.plan.handler("", m.ctx(d));
	t("leaving by hand: asked once, nothing sent", [m.selects.length, m.emitted.filter(([c]) => c === "user").length], [1, 0]);
	t("leaving by hand: unrestricted again", await m.call(d, "write", { path: join(d, "src/b.txt") }), undefined);
	const msg = (text) => ({ type: "message", message: { role: "assistant", content: [{ type: "text", text }], stopReason: "stop" } });
	const br = await load({}, { entries: [msg(PLAN)], branch: [msg("No plan on this branch.")] }); await br.start(d);
	await br.commands.plan.handler("", br.ctx(d)); await br.commands.plan.handler("", br.ctx(d));
	t("leaving by hand: the current branch is read, not every entry", br.selects.length, 0);
	t("leaving by hand: no mode prompt section (only the task-size one)", (() => { const s = {}; m.handlers.before_agent_start({ systemPromptOptions: { sections: s } }); return Object.keys(s); })(), ["lets_code_task_size"]);
	const c = await load({ LETS_CODE_SUBAGENT_DEPTH: "1" });
	t("plan alone, child: inert", Object.keys(c.handlers).length, 0);
	// with the orchestration too: each goes back to where it came from
	process.env.LETS_CODE_ORCHESTRATOR_ON = "1";
	const o = await load({}); await o.start(d);
	t("plan and orchestration: both commands", Object.keys(o.commands).sort(), ["auto-answer", "mode", "orchestration", "plan"]);
	await o.commands.plan.handler("", o.ctx(d)); await o.commands.orchestration.handler("", o.ctx(d));
	t("plan -> orchestration", modes(o).at(-1)?.role, "orchestration");
	await o.commands.orchestration.handler("", o.ctx(d));
	t("orchestration leaves back to plan", [modes(o).at(-1)?.role, blocked(await o.call(d, "write", { path: join(d, "src/b.txt") }))], ["plan", true]);
	await o.commands.plan.handler("", o.ctx(d));
	t("plan leaves to unrestricted", [modes(o).at(-1)?.off, await o.call(d, "write", { path: join(d, "src/b.txt") })], [true, undefined]);
	// plan -> orchestration -> plan again: no bouncing between the two on the way out
	await o.commands.plan.handler("", o.ctx(d)); await o.commands.orchestration.handler("", o.ctx(d)); await o.commands.plan.handler("", o.ctx(d));
	t("back into plan from orchestration", modes(o).at(-1)?.role, "plan");
	await o.commands.plan.handler("", o.ctx(d));
	t("  then out: unrestricted, not orchestration", [modes(o).at(-1)?.off, await o.call(d, "write", { path: join(d, "src/b.txt") })], [true, undefined]);
	await o.commands.orchestration.handler("", o.ctx(d)); await o.commands.plan.handler("", o.ctx(d)); await o.commands.orchestration.handler("", o.ctx(d));
	await o.commands.orchestration.handler("", o.ctx(d));
	t("orchestration -> plan -> orchestration, then out: unrestricted", [modes(o).at(-1)?.off, await o.call(d, "write", { path: join(d, "src/b.txt") })], [true, undefined]);
	delete process.env.LETS_CODE_ORCHESTRATOR_ON; delete process.env.LETS_CODE_PLAN_ON; process.env.LETS_CODE_MANDATE_ON = "1";
}
// --- plan for orchestration: with the experts on, a plan is written for
// orchestration and carried out by it; without them, as before
{
	const PLAN = "I read the code.\n\nPlan:\n1. software-factory: add x\n2. researcher: check y";
	const end = (h, d, text) => h.handlers.agent_end({ type: "agent_end", messages: [{ role: "user", content: "go" }, { role: "assistant", content: [{ type: "text", text }], stopReason: "stop" }] }, h.ctx(d));
	const modes = (h) => h.emitted.filter(([c]) => c === "lets-code:mode").map(([, x]) => x);
	const section = (h) => { const s = {}; h.handlers.before_agent_start({ systemPromptOptions: { sections: s } }); return s.lets_code_mandate ?? ""; };
	const run = (h, d, input) => h.toolDefs.mode.execute("m1", input, undefined, undefined, h.ctx(d));
	const text = (r) => r.content[0].text;
	const d = repo();
	delete process.env.LETS_CODE_MANDATE_ON; process.env.LETS_CODE_PLAN_ON = "1"; process.env.LETS_CODE_ORCHESTRATOR_ON = "1";
	process.env.LETS_CODE_EXPERTS_ON = "1"; process.env.LETS_CODE_SUBAGENTS_ON = "1";
	// happy: the prompt asks for a plan for orchestration
	const h = await load({}, { answers: ["Execute with orchestration"] }); await h.start(d);
	await h.commands.plan.handler("", h.ctx(d));
	t("plan, experts on: the plan is written for orchestration", [/Write the plan for orchestration/.test(section(h)), /software-factory for any code change/.test(section(h))], [true, true]);
	// happy: the dialog offers orchestration first; it carries the plan out
	await end(h, d, PLAN);
	t("plan ready, experts on: orchestration is the first choice", h.options.at(-1), ["Execute with orchestration", "Execute here", "Refine the plan", "Stay in plan mode"]);
	t("Execute with orchestration: in orchestration", [modes(h).at(-1)?.role, blocked(await h.call(d, "write", { path: join(d, "src/b.txt") }))], ["orchestration", true]);
	t("Execute with orchestration: the orchestrate message", [/^Carry out the plan you wrote above by orchestration/.test(h.emitted.at(-1)?.[1] ?? ""), /have each delivery reviewed/.test(h.emitted.at(-1)?.[1] ?? "")], [true, true]);
	t("Execute with orchestration: the plan persisted, marked", h.appended.filter(([type]) => type === "lets-code-plan").at(-1)?.[1]?.orchestrated, true);
	// negative: leaving orchestration does not go back to plan, but to where plan came from
	await h.commands.orchestration.handler("", h.ctx(d));
	t("after a carried-out plan: /orchestration leaves to unrestricted, not plan", [modes(h).at(-1)?.off, await h.call(d, "write", { path: join(d, "src/b.txt") })], [true, undefined]);
	// happy: Execute here runs the plan in the session, as before
	const e = await load({}, { answers: ["Execute here"] }); await e.start(d);
	await e.commands.plan.handler("", e.ctx(d)); await end(e, d, PLAN);
	t("Execute here: unrestricted, the execute message", [modes(e).at(-1)?.off, /^Execute the plan you wrote above/.test(e.emitted.at(-1)?.[1] ?? "")], [true, true]);
	// negative: Stay keeps plan, nothing sent
	const st = await load({}, { answers: ["Stay in plan mode"] }); await st.start(d);
	await st.commands.plan.handler("", st.ctx(d)); await end(st, d, PLAN);
	t("Stay: still plan, nothing sent", [modes(st).at(-1)?.role, st.emitted.filter(([c]) => c === "user").length], ["plan", 0]);
	// happy: the agent's ask out of plan into orchestration carries the plan
	const a = await load({}, { answers: ["Switch to orchestration"], tools: ["read", "bash", "edit", "write", "grep", "find", "ls", "mode"] }); await a.start(d);
	await a.commands.plan.handler("", a.ctx(d));
	const r = await run(a, d, { to: "orchestration", reason: "You approved the plan." });
	t("mode tool, plan -> orchestration: told to carry out the plan, not that writing is open", [/Carry out the approved plan/.test(text(r)), /Writing is open again/.test(text(r)), /never test or verify a delivery yourself/.test(text(r))], [true, false, true]);
	await a.commands.orchestration.handler("", a.ctx(d));
	t("mode tool, plan -> orchestration: leaving goes to unrestricted, not plan", modes(a).at(-1)?.off, true);
	// negative: /orchestration typed in plan still comes back to plan (no plan carried)
	const b = await load({}); await b.start(d);
	await b.commands.plan.handler("", b.ctx(d)); await b.commands.orchestration.handler("", b.ctx(d)); await b.commands.orchestration.handler("", b.ctx(d));
	t("/orchestration typed in plan: leaving goes back to plan", modes(b).at(-1)?.role, "plan");
	// negative: the experts off: no orchestration in the prompt or the dialog
	delete process.env.LETS_CODE_EXPERTS_ON;
	const n = await load({}, { answers: ["Execute the plan"] }); await n.start(d);
	await n.commands.plan.handler("", n.ctx(d));
	t("plan, experts off: no orchestration in the prompt", /orchestration/.test(section(n)), false);
	await end(n, d, PLAN);
	t("plan ready, experts off: the old choices", n.options.at(-1), ["Execute the plan", "Refine the plan", "Stay in plan mode"]);
	t("plan ready, experts off: executed here", [modes(n).at(-1)?.off, /^Execute the plan you wrote above/.test(n.emitted.at(-1)?.[1] ?? "")], [true, true]);
	// negative: experts on but no orchestration role (plan alone): no orchestration either
	process.env.LETS_CODE_EXPERTS_ON = "1"; delete process.env.LETS_CODE_ORCHESTRATOR_ON;
	const pa = await load({}, { answers: ["Execute the plan"] }); await pa.start(d);
	await pa.commands.plan.handler("", pa.ctx(d)); await end(pa, d, PLAN);
	t("plan alone, experts on: no orchestration to hand to", [/orchestration/.test(section(pa)) || modes(pa).at(-1)?.role === "orchestration", pa.options.at(-1)?.[0]], [false, "Execute the plan"]);
	// the mandate on: the same, with orchestration a role there
	delete process.env.LETS_CODE_PLAN_ON; process.env.LETS_CODE_MANDATE_ON = "1";
	const on = await load({ LETS_CODE_MODE: "plan" }, { answers: ["Execute with orchestration"] }); await on.start(d);
	await end(on, d, PLAN);
	t("mandate on, experts on: plan carried out by orchestration", modes(on).at(-1)?.role, "orchestration");
	await on.commands.orchestration.handler("", on.ctx(d));
	t("mandate on: leaving goes to the default, not plan", modes(on).at(-1)?.role, "auto");
	delete process.env.LETS_CODE_EXPERTS_ON; delete process.env.LETS_CODE_SUBAGENTS_ON;
}
// --- orchestration: deliveries are reviewed, never verified by the session itself
{
	const h = await load({ LETS_CODE_MODE: "orchestration" }); const d = repo(); await h.start(d);
	const s = {}; h.handlers.before_agent_start({ systemPromptOptions: { sections: s } });
	t("orchestration: every delivery reviewed, by the reviewer experts", [/never test or verify a delivery yourself/.test(s.lets_code_mandate), /expert-reviewer/.test(s.lets_code_mandate), /APPROVE: go on; REVISE: back to the one who did it/.test(s.lets_code_mandate)], [true, true, true]);
	t("orchestration: the factory's verdict is taken", /software-factory run comes reviewed/.test(s.lets_code_mandate), true);
	t("orchestration: a detailed request is passed word for word, no research of its own", [/A request that already says what to build is the ticket: pass it word for word/.test(s.lets_code_mandate), /do not research the domain or restate the spec yourself/.test(s.lets_code_mandate)], [true, true]);
	t("orchestration: a run blocked or stuck after its build goes final, not stopped", /blocked or stuck after its build .* goes to the final approval as it is with decision final .* and you commit it: stopping it loses the work/.test(s.lets_code_mandate), true);
	t("orchestration: no tests of its own (refused)", blocked(await h.call(d, "bash", { command: "pytest -q" })), true);
	t("orchestration: the reviewers may be dispatched", [await h.call(d, "expert", { action: "run", name: "expert-reviewer", brief: {} }), await h.call(d, "expert", { action: "run", name: "design-reviewer", brief: {} })], [undefined, undefined]);
	t("orchestration: the plan section is not added outside plan", /Write the plan for orchestration/.test(s.lets_code_mandate), false);
}
// --- the old name: orchestrator is still taken where a mode is named; the command is renamed
{
	const d = repo();
	const modes = (h) => h.emitted.filter(([c]) => c === "lets-code:mode").map(([, x]) => x);
	const h = await load({ LETS_CODE_MODE: "orchestrator" }, { answers: ["Switch to orchestration"], tools: ["read", "bash", "edit", "write", "grep", "find", "ls", "mode"] }); await h.start(d);
	t("LETS_CODE_MODE=orchestrator: orchestration", [modes(h).at(-1)?.role, blocked(await h.call(d, "write", { path: join(d, "src/b.txt") }))], ["orchestration", true]);
	t("/orchestration registered, /orchestrator not", ["orchestration" in h.commands, "orchestrator" in h.commands], [true, false]);
	await h.commands.mode.handler("auto", h.ctx(d));
	const r = await h.toolDefs.mode.execute("m1", { to: "orchestrator", reason: "big" }, undefined, undefined, h.ctx(d));
	t("mode tool: the old name asks for orchestration", [/^Mode is now orchestration/.test(r.content[0].text), h.selects.at(-1)], [true, "The agent asks to switch mode: auto → orchestration\nbig"]);
	t("mode tool: a name that is neither is refused", (await h.toolDefs.mode.execute("m1", { to: "orchestrate", reason: "" }, undefined, undefined, h.ctx(d))).isError, true);
	// a manifest that names the old one: mapped
	writeFileSync(join(agentDir, "mandate.json"), JSON.stringify({ default: "orchestrator", cycle: ["auto", "orchestrator"], roles: { orchestrator: { network: "off" } } }));
	const m = await load({}); await m.start(d);
	t("manifest: default orchestrator is orchestration", modes(m).at(-1)?.role, "orchestration");
	t("manifest: the role's settings land on orchestration", modes(m).at(-1)?.network, "off");
	await m.shortcuts["alt+m"].handler(m.ctx(d)); await m.shortcuts["alt+m"].handler(m.ctx(d));
	t("manifest: the cycle maps the old name", modes(m).at(-1)?.role, "orchestration");
	rmSync(join(agentDir, "mandate.json"));
	// negative: an unknown mode by name is refused, nothing changes
	await m.commands.mode.handler("orchestrat", m.ctx(d));
	t("/mode with an unknown name: warned, mode kept", [m.notices.some((x) => /unknown mode 'orchestrat'/.test(x)), modes(m).at(-1)?.role], [true, "orchestration"]);
}
// --- the agent is told to ask for plan mode on a medium or large task
{
	const h = await load({}, { tools: ["read", "bash", "edit", "write", "grep", "find", "ls", "mode"] });
	const def = h.toolDefs.mode;
	t("mode tool: plan first for a medium or large task", [/enter plan mode first when a task looks medium or large/.test(def.description), /plan first for a medium or large task/.test(def.promptSnippet)], [true, true]);
	t("mode tool: out of plan to orchestration for a plan, auto only for a few lines", /to orchestration, if listed, to carry out a plan; auto for a change of a few lines/.test(def.description), true);
	t("mode tool: still asks, the user decides", /they confirm or decline/.test(def.description), true);
}
// --- the plan's steps sized to the model's window
{
	const { mod } = await load({});
	const cb = mod.contextBudget;
	const B = (w, files, lines, steps, write) => ({ window: w, files, lines, steps, write });
	t("budget: 32k window, 8k cap", cb(32768, 8192), B(32768, 2, 619, 6, 409));
	t("budget: 128k window", cb(131072, 32768), B(131072, 10, 3076, 12, 1600));
	t("budget: 1M window: capped", cb(1000000, 32000), B(1000000, 15, 6000, 12, 1600));
	t("budget: no cap given: a quarter of the window", cb(32768), B(32768, 2, 619, 6, 409));
	t("budget: a cap as large as the window: a quarter instead", cb(32768, 40000), B(32768, 2, 619, 6, 409));
	t("budget: a window too small for room: the floor", cb(8192, 4096), B(8192, 1, 150, 3, 204));
	t("budget: shrink halves the reading", cb(32768, 8192, 1), B(32768, 1, 309, 6, 409));
	t("budget: shrink never below the floor", cb(32768, 8192, 3), B(32768, 1, 150, 6, 409));
	t("budget: the write limit follows the reply cap, not the window", [cb(32768, 2000).write, cb(262144, 4096).write, cb(32768, 8192, 2).write], [100, 204, 409]);
	t("budget: no window, no budget", [cb(0, 8192), cb(undefined), cb(-5), cb("x")], [null, null, null, null]);
	t("ran short: compacted", mod.ranShort(1000, 1, 32768), true);
	t("ran short: a request at 80% of the window", mod.ranShort(27000, 0, 32768), true);
	t("ran short: not at 60%, not compacted", mod.ranShort(20000, 0, 32768), false);
	t("ran short: no window, not compacted: no", mod.ranShort(900000, 0, undefined), false);
	const d = repo();
	delete process.env.LETS_CODE_MANDATE_ON; process.env.LETS_CODE_PLAN_ON = "1"; process.env.LETS_CODE_ORCHESTRATOR_ON = "1";
	process.env.LETS_CODE_EXPERTS_ON = "1"; process.env.LETS_CODE_SUBAGENTS_ON = "1";
	const sec = (h, ctx) => { const s = {}; h.handlers.before_agent_start({ systemPromptOptions: { sections: s } }, ctx); return s.lets_code_mandate ?? ""; };
	const h = await load({}); await h.start(d); await h.commands.plan.handler("", h.ctx(d));
	t("plan, 32k model: steps sized to it", sec(h, { model: { contextWindow: 32768, maxTokens: 8192 } }).includes("Size each step to the model's context (32768 tokens): at most 2 files changed and about 619 lines read per step, and at most 6 steps in one plan"), true);
	t("plan, 32k model: a step writes in parts past one reply", sec(h, { model: { contextWindow: 32768, maxTokens: 8192 } }).includes("One reply holds about 409 lines: a step that writes more says to write it in parts"), true);
	t("plan, 1M model: larger steps", /\(1000000 tokens\): at most 15 files changed and about 6000 lines/.test(sec(h, { model: { contextWindow: 1000000, maxTokens: 32000 } })), true);
	t("plan, a 1-file budget: 'file', not 'files'", /at most 1 file changed/.test(sec(h, { model: { contextWindow: 8192, maxTokens: 4096 } })), true);
	const u = await load({}); await u.start(d); await u.commands.plan.handler("", u.ctx(d));
	t("plan, the window unknown: no sizes", /Size each step/.test(sec(u, {})), false);
	delete process.env.LETS_CODE_EXPERTS_ON;
	const n = await load({}); await n.start(d); await n.commands.plan.handler("", n.ctx(d));
	t("plan, experts off: no sizes either", /Size each step/.test(sec(n, { model: { contextWindow: 32768, maxTokens: 8192 } })), false);
	process.env.LETS_CODE_EXPERTS_ON = "1";
	const o = await load({}); await o.start(d); await o.commands.orchestration.handler("", o.ctx(d));
	t("orchestration, a known window: tickets kept short", sec(o, { hasUI: true, model: { contextWindow: 32768, maxTokens: 8192 } }).includes("Your replies are cut at about 409 lines: keep each ticket and decision short"), true);
	t("orchestration, with a UI: agrees the ticket with the user (nothing added)", /No one can be asked/.test(sec(o, { hasUI: true })), false);
	t("orchestration, no UI: agrees the ticket itself", sec(o, { hasUI: false }).includes("No one can be asked in this session: agree the ticket yourself"), true);
	const ou = await load({}); await ou.start(d); await ou.commands.orchestration.handler("", ou.ctx(d));
	t("orchestration, window unknown: no reply size", /Your replies are cut/.test(sec(ou, { hasUI: true })), false);
	t("orchestration: no step sizes outside plan, told to split after a short run", [/Size each step/.test(sec(o, { model: { contextWindow: 32768 } })), /ran short of context, give the remaining steps in smaller parts/.test(sec(o, {}))], [false, true]);
	delete process.env.LETS_CODE_EXPERTS_ON; delete process.env.LETS_CODE_SUBAGENTS_ON; delete process.env.LETS_CODE_ORCHESTRATOR_ON; delete process.env.LETS_CODE_PLAN_ON;
	process.env.LETS_CODE_MANDATE_ON = "1";
}
// --- orchestration trims its older turns before each request
{
	const { mod } = await load({});
	const big = "x".repeat(5000);
	const A = (content) => ({ role: "assistant", content });
	const R = (text) => ({ role: "toolResult", toolCallId: "c", content: [{ type: "text", text }] });
	const msgs = [{ role: "user", content: [{ type: "text", text: "task: " + big }] },
		A([{ type: "toolCall", id: "c1", name: "expert", arguments: { action: "run", brief: { ticket: big, decision: "x" } } }]), R(big),
		A([{ type: "text", text: big }]),
		A([{ type: "toolCall", id: "c2", name: "expert", arguments: { brief: { ticket: big } } }]), R(big),
		A([{ type: "text", text: "short" }])];
	const out = mod.trimOld(msgs);
	const len = (m) => JSON.stringify(m).length;
	t("trim: an old tool result cut to head and tail, with a note", [len(out[2]) < 2500, /older turn trimmed: the run's ledger and artifacts have it all/.test(out[2].content[0].text), out[2].content[0].text.startsWith("xxx")], [true, true, true]);
	t("trim: an old tool call's long fields cut, the rest kept", [out[1].content[0].arguments.brief.ticket.length < 2000, out[1].content[0].arguments.brief.decision, out[1].content[0].arguments.action, out[1].content[0].name], [true, "x", "run", "expert"]);
	t("trim: old long text cut", out[3].content[0].text.length < 2000, true);
	t("trim: the last two assistant turns and what follows kept whole", [out[4] === msgs[4], out[5] === msgs[5], out[6] === msgs[6]], [true, true, true]);
	t("trim: the user's request never cut, however long", [out[0] === msgs[0], out[0].content[0].text.length], [true, 5006]);
	const later = mod.trimOld([...msgs.slice(0, 3), { role: "user", content: [{ type: "text", text: "answer: " + big }] }, ...msgs.slice(3)]);
	t("trim: a later user message never cut either", later[3].content[0].text.length, 5008);
	t("trim: nothing long and old: no change", mod.trimOld([A([{ type: "text", text: "a" }]), R("b"), A([{ type: "text", text: "c" }]), R("d"), A([{ type: "text", text: "e" }])]), null);
	t("trim: two assistant turns or fewer: no change", mod.trimOld([A([{ type: "text", text: big }]), R(big), A([{ type: "text", text: "e" }])]), null);
	const d = repo();
	const o = await load({ LETS_CODE_MODE: "orchestration" }); await o.start(d);
	t("context hook: orchestration trims", !!(await o.handlers.context({ messages: msgs }))?.messages, true);
	const a = await load({ LETS_CODE_MODE: "auto" }); await a.start(d);
	t("context hook: other modes left alone", await a.handlers.context({ messages: msgs }), undefined);
}
// --- orchestration with no one to answer: a turn that waits for approval is told to go on
{
	const d = repo();
	const ask = { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "Here is the ticket. Approve and I'll run the factory." }] };
	const o = await load({ LETS_CODE_MODE: "orchestration" }, { ui: false }); await o.start(d);
	o.handlers.before_agent_start({ systemPromptOptions: { sections: {} } }, { hasUI: false });
	const r1 = await o.handlers.turn_end({ message: ask });
	t("no UI, no factory run yet, a turn ends waiting: told to go on", [r1?.continue, /No one can answer in this session/.test(r1?.entries?.[0]?.content ?? "")], [true, true]);
	await o.handlers.turn_end({ message: ask });
	t("no UI: at most MAX_GO_NUDGES", await o.handlers.turn_end({ message: ask }), undefined);
	const o2 = await load({ LETS_CODE_MODE: "orchestration" }, { ui: false }); await o2.start(d);
	o2.handlers.before_agent_start({ systemPromptOptions: { sections: {} } }, { hasUI: false });
	await o2.handlers.tool_call({ toolName: "expert", input: { action: "run", name: "software-factory", brief: { ticket: "T" } } }, o2.ctx(d));
	t("no UI, after the factory started: the final summary is not nudged", await o2.handlers.turn_end({ message: ask }), undefined);
	t("no UI: a turn with a tool call is not nudged", await (async () => { const x = await load({ LETS_CODE_MODE: "orchestration" }, { ui: false }); await x.start(d); x.handlers.before_agent_start({ systemPromptOptions: { sections: {} } }, { hasUI: false }); return x.handlers.turn_end({ message: { role: "assistant", stopReason: "toolUse", content: [{ type: "toolCall", name: "bash" }] } }); })(), undefined);
	const u = await load({ LETS_CODE_MODE: "orchestration" }, { ui: true }); await u.start(d);
	u.handlers.before_agent_start({ systemPromptOptions: { sections: {} } }, { hasUI: true });
	t("with a UI: the user answers, no nudge", await u.handlers.turn_end({ message: ask }), undefined);
	const a = await load({ LETS_CODE_MODE: "auto" }, { ui: false }); await a.start(d);
	t("other modes: no nudge", await a.handlers.turn_end?.({ message: ask }), undefined);
}
// --- task size: the section in the prompt, and the first write of a large request held back once
{
	const { mod } = await load({});
	const big = "Build a JSONPath engine.\n" + Array.from({ length: 9 }, (_, i) => `${i + 1}. rule number ${i + 1}`).join("\n");
	t("looksLarge: many rules, a long spec, a short fix", [mod.looksLarge(big), mod.looksLarge("x".repeat(1500)), mod.looksLarge("Fix the off-by-one in stats.py: median of an even list."), mod.looksLarge("- a\n- b\n- c")], [true, true, false, false]);
	// short but large: building an app, game or system, in stages or with several parts named
	const large = ["build a small browser snake game with a score board, levels and a settings panel, piece by piece",
		"build a small browser snake game with a score board, levels and a settings panel",
		"lets design this software, piece by piece, stage by stage, 2 agents per stage",
		"Create a todo app from scratch.",
		"Implement a chat server with rooms, private messages, history and a web client.",
		"Make a racing game in stages: track, physics, AI, rendering and UI."];
	t("looksLarge: short requests to build something large", large.map((x) => mod.looksLarge(x)), large.map(() => true));
	const small = ["Fix the typo in README", "fix the typo in README.md", "What does the build script do?", "How would I build a game piece by piece?",
		"Rename getUser to fetchUser in src/api.ts", "Create a CLI tool that prints hello.", "Write a test for the api client.", "Explain how the app starts.",
		"Fix the bug in the game loop with the score, the levels and the timer.", "add a settings panel", "make the build faster", "Why does the server crash with large files, many users and slow disks?",
		"Bump the version to 1.2.0", "write a function that sums a list"];
	t("looksLarge: questions and one-file fixes stay small", small.map((x) => mod.looksLarge(x)), small.map(() => false));
	// the tester's set (PR #140): misspellings, "I want/need", polite asks, step by step, parts after a colon, a new game or app of its own
	const large2 = ["lets design this software, peice by peice, first plan stages, then build each one", "Build a snake game", "I want a chess engine with move generation, search and a UCI interface",
		"Can you build a discord bot that tracks game stats, posts leaderboards and handles roles?", "Implement a tiny compiler for a toy language: lexer, parser, type checker, codegen",
		"create a kanban board app like trello, step by step", "I need a personal finance tracker app with budgets, charts and CSV import", "scaffold a new microservice for notifications with email, sms and push channels",
		"write a pacman clone in python", "build an end-to-end pipeline for ingesting logs into a searchable store", "build me a todo app with auth, sharing, and reminders"];
	t("looksLarge: more ways to ask for something large", large2.filter((x) => !mod.looksLarge(x)), []);
	const small2 = ["Make the tool print help text with examples, flags and exit codes", "make the tool output json with name, size and date", "code the API end to end tests", "fix the end-to-end test for checkout in the web app",
		"Make the tool faster, from scratch", "write a test project setup with jest, ts-jest and eslint", "How do I build this app?", "Build the project and run the tests", "Create a simple app.py that prints hello",
		"make a new game mode for the app", "create a GitHub Actions workflow for the project with lint, test and build jobs", "implement pagination in the users API with limit, offset and total count"];
	t("looksLarge: changes to what is there, and tests, stay small", small2.filter((x) => mod.looksLarge(x)), []);
	t("clearlyLarge: only a long spec or building in stages", [mod.clearlyLarge(big), mod.clearlyLarge("build a snake game piece by piece"), mod.clearlyLarge("Build a snake game"), mod.clearlyLarge("build me a todo app with auth, sharing, and reminders")], [true, true, false, false]);
	const d = repo();
	delete process.env.LETS_CODE_MANDATE_ON; process.env.LETS_CODE_PLAN_ON = "1";
	const sec = (h, prompt) => { const s = {}; h.handlers.before_agent_start({ prompt, systemPromptOptions: { sections: s } }, { hasUI: true }); return s; };
	const h = await load({}); await h.start(d);
	t("default mode with plan there: the task-size section", /Task size: before you start, judge the request/.test(sec(h, big).lets_code_task_size ?? ""), true);
	const w1 = await h.call(d, "write", { path: join(d, "src/b.txt") });
	t("large request, no mode asked: the first write held back, with why", [blocked(w1), /looks medium or large/.test(w1?.reason ?? "")], [true, true]);
	t("large request: the second write goes through", await h.call(d, "write", { path: join(d, "src/b.txt") }), undefined);
	const s2 = await load({}); await s2.start(d); sec(s2, "Fix the typo in README.md.");
	t("small request: no write held back", await s2.call(d, "write", { path: join(d, "src/b.txt") }), undefined);
	const m = await load({}, { tools: ["read", "bash", "edit", "write", "grep", "find", "ls", "mode"] }); await m.start(d); sec(m, big);
	await m.call(d, "mode", { to: "plan", reason: "large" });
	await m.commands.plan.handler("", m.ctx(d)); await m.commands.plan.handler("", m.ctx(d));
	t("large request, plan mode asked for: no write held back", await m.call(d, "write", { path: join(d, "src/b.txt") }), undefined);
	const p = await load({}); await p.start(d); await p.commands.plan.handler("", p.ctx(d));
	t("in plan mode: no task-size section (it is the plan)", "lets_code_task_size" in sec(p, big), false);
	const c = await load({ LETS_CODE_SUBAGENT_DEPTH: "1" });
	t("a subagent: no section (the plugin is inert there)", Object.keys(c.handlers).length, 0);
	delete process.env.LETS_CODE_PLAN_ON; process.env.LETS_CODE_MANDATE_ON = "1";
	const a = await load({ LETS_CODE_MODE: "auto" }); await a.start(d);
	t("mandate on, auto: the section, and the hold-back once", ["lets_code_task_size" in sec(a, big), blocked(await a.call(d, "write", { path: join(d, "src/b.txt") }))], [true, true]);
	const o = await load({ LETS_CODE_MODE: "orchestration" }); await o.start(d);
	t("orchestration: no task-size section", "lets_code_task_size" in sec(o, big), false);
}
// --- a large request with a UI: the user is offered plan mode first
{
	const big = "Build a JSONPath engine.\n" + Array.from({ length: 9 }, (_, i) => `${i + 1}. rule number ${i + 1}`).join("\n");
	const d = repo();
	delete process.env.LETS_CODE_MANDATE_ON; process.env.LETS_CODE_PLAN_ON = "1"; process.env.LETS_CODE_ORCHESTRATOR_ON = "1";
	process.env.LETS_CODE_EXPERTS_ON = "1"; process.env.LETS_CODE_SUBAGENTS_ON = "1";
	const start = (h, prompt) => h.handlers.before_agent_start({ prompt, systemPromptOptions: { sections: {} } }, h.ctx(d));
	const modes = (h) => h.emitted.filter(([c]) => c === "lets-code:mode").map(([, x]) => x);
	const yes = await load({}, { answers: [(o) => o[1]] }); await yes.start(d); await start(yes, big);
	t("large request, UI: offered, orchestration in stages first, plan carries on by orchestration", [yes.selects.at(-1), yes.options.at(-1)], ["This request looks medium or large (a long spec, many rules, or an app or system to build).", ["Orchestrate it in stages (recommended)", "Plan it first, then carry it out by orchestration", "Go ahead in yolo mode"]]);
	t("plan taken: in plan mode, writes refused by plan, not by the hold-back", [modes(yes).at(-1)?.role, /plan/i.test((await yes.call(d, "write", { path: join(d, "src/b.txt") }))?.reason ?? ""), /looks medium or large/.test((await yes.call(d, "write", { path: join(d, "src/b.txt") }))?.reason ?? "")], ["plan", true, false]);
	const orch = await load({}, { answers: [(o) => o[0]] }); await orch.start(d);
	const osec = {}; await orch.handlers.before_agent_start({ prompt: big, systemPromptOptions: { sections: osec } }, orch.ctx(d));
	t("orchestration taken: in orchestration, its prompt (stages) in this very turn, with a notice", [modes(orch).at(-1)?.role, /built in stages/.test(osec.lets_code_mandate ?? ""), /## Stage 1/.test(osec.lets_code_mandate ?? ""), orch.notices.some((m) => /^mode: orchestration \(a large task/.test(m))], ["orchestration", true, true, true]);
	t("orchestration taken: writes refused by orchestration", /orchestration/.test((await orch.call(d, "write", { path: join(d, "src/b.txt") }))?.reason ?? ""), true);
	const no = await load({}, { answers: [(o) => o.at(-1)] }); await no.start(d); await start(no, big);
	t("offer declined: no mode change, and no hold-back on the first write", [modes(no).length, await no.call(d, "write", { path: join(d, "src/b.txt") })], [0, undefined]);
	// a short request that asks to build something large: offered too
	const snake = await load({}, { answers: [(o) => o.at(-1)] }); await snake.start(d); await start(snake, "build a small browser snake game with a score board, levels and a settings panel, piece by piece");
	t("short but large request: offered", snake.options.at(-1)?.[0], "Orchestrate it in stages (recommended)");
	// LARGE_TASKS: orchestrate switches at once (no dialog), off offers nothing and holds nothing back
	const sw = await load({ LETS_CODE_LARGE_TASKS: "orchestrate" }); await sw.start(d); await start(sw, big);
	t("LARGE_TASKS=orchestrate: switched at once, with a notice, no dialog", [modes(sw).at(-1)?.role, sw.selects.length, sw.notices.some((m) => /LARGE_TASKS=orchestrate/.test(m))], ["orchestration", 0, true]);
	const sws = await load({ LETS_CODE_LARGE_TASKS: "orchestrate" }); await sws.start(d); await start(sws, "Fix the typo in README.md.");
	t("LARGE_TASKS=orchestrate: a small request stays", [modes(sws).length, sws.selects.length], [0, 0]);
	const errs = []; const realErr = process.stderr.write.bind(process.stderr); process.stderr.write = (m) => { errs.push(String(m)); return true; };
	const swh = await load({ LETS_CODE_LARGE_TASKS: "orchestrate" }, { ui: false }); await swh.start(d); await start(swh, big);
	const swq = await load({ LETS_CODE_LARGE_TASKS: "orchestrate" }, { ui: false }); await swq.start(d); await start(swq, "Build a snake game");
	process.stderr.write = realErr;
	t("LARGE_TASKS=orchestrate, no UI: switched on a strong sign, with a line on stderr", [modes(swh).at(-1)?.role, errs.some((m) => /switched to orchestration \(LARGE_TASKS=orchestrate\)/.test(m))], ["orchestration", true]);
	t("LARGE_TASKS=orchestrate, no UI: a weaker sign does not switch", [modes(swq).length, errs.length], [0, 1]);
	// orchestration entered for a large task: its prompt says to send a stage plan; /orchestration by hand does not
	const hint = await load({}, { answers: [(o) => o[0]] }); await hint.start(d);
	const hs = {}; await hint.handlers.before_agent_start({ prompt: big, systemPromptOptions: { sections: hs } }, hint.ctx(d));
	const hand = await load({}); await hand.start(d); await hand.commands.orchestration.handler("", hand.ctx(d));
	const hh = {}; await hand.handlers.before_agent_start({ prompt: "hi", systemPromptOptions: { sections: hh } }, hand.ctx(d));
	t("large task into orchestration: send it as brief stages, not one ticket", [hs.lets_code_mandate.includes(hint.mod.STAGED_HINT), (hh.lets_code_mandate ?? "").includes(hint.mod.STAGED_HINT)], [true, false]);
	const off = await load({ LETS_CODE_LARGE_TASKS: "off" }, { ui: false }); await off.start(d);
	const offSec = {}; await off.handlers.before_agent_start({ prompt: big, systemPromptOptions: { sections: offSec } }, off.ctx(d));
	t("LARGE_TASKS=off: no offer, no section, no hold-back", [off.selects.length, "lets_code_task_size" in offSec, await off.call(d, "write", { path: join(d, "src/b.txt") })], [0, false, undefined]);
	const offUi = await load({ LETS_CODE_LARGE_TASKS: "off" }); await offUi.start(d); await start(offUi, big);
	t("LARGE_TASKS=off, UI: no offer", offUi.selects.length, 0);
	delete process.env.LETS_CODE_LARGE_TASKS;
	const bad = await load({ LETS_CODE_LARGE_TASKS: "maybe" }); t("LARGE_TASKS: anything else reads as suggest", bad.mod.readLargeTasks(), "suggest");
	delete process.env.LETS_CODE_LARGE_TASKS;
	const sec2 = {}; const so = await load({}); await so.start(d); await so.handlers.before_agent_start({ prompt: "hi", systemPromptOptions: { sections: sec2 } }, so.ctx(d));
	t("orchestration there: the task-size section sends a large task to orchestration, in stages", [/goes to orchestration/.test(sec2.lets_code_task_size ?? ""), /split into stages, each built by its own software-factory run/.test(sec2.lets_code_task_size ?? "")], [true, true]);
	const small = await load({}, { answers: [(o) => o[0]] }); await small.start(d); await start(small, "Fix the typo in README.md.");
	t("small request: no offer", small.selects.length, 0);
	const head = await load({}, { ui: false }); await head.start(d); await start(head, big);
	t("no UI: no offer; the first write is held back as before", [head.selects.length, /looks medium or large/.test((await head.call(d, "write", { path: join(d, "src/b.txt") }))?.reason ?? "")], [0, true]);
	const inPlan = await load({}, { answers: [(o) => o[0]] }); await inPlan.start(d); await inPlan.commands.plan.handler("", inPlan.ctx(d)); const n0 = inPlan.selects.length; await start(inPlan, big);
	t("already in plan mode: no offer", inPlan.selects.length - n0, 0);
	delete process.env.LETS_CODE_EXPERTS_ON;
	const noExp = await load({}, { answers: [(o) => o[1]] }); await noExp.start(d); await start(noExp, big);
	t("experts off: plan first, without orchestration", noExp.options.at(-1), ["Plan it first", "Go ahead in yolo mode"]);
	const noExpSw = await load({ LETS_CODE_LARGE_TASKS: "orchestrate" }, { answers: [(o) => o.at(-1)] }); await noExpSw.start(d); await start(noExpSw, big);
	t("experts off, LARGE_TASKS=orchestrate: today's plan offer, no switch", [noExpSw.options.at(-1), modes(noExpSw).length], [["Plan it first", "Go ahead in yolo mode"], 0]);
	delete process.env.LETS_CODE_LARGE_TASKS;
	delete process.env.LETS_CODE_SUBAGENTS_ON; delete process.env.LETS_CODE_ORCHESTRATOR_ON; delete process.env.LETS_CODE_PLAN_ON;
	process.env.LETS_CODE_MANDATE_ON = "1";
	const auto = await load({ LETS_CODE_MODE: "auto" }, { answers: [(o) => o[1]] }); await auto.start(d); await start(auto, big);
	t("mandate on, auto: offered, go ahead names the mode", auto.options.at(-1)?.at(-1), "Go ahead in auto mode");
}
// --- the /mode menu and the agent's mode tool
{
	const pick = (name) => (opts) => opts.find((o) => o.slice(2).startsWith(`${name} — `));
	const run = (h, d, input) => h.toolDefs.mode.execute("m1", input, undefined, undefined, h.ctx(d));
	const text = (r) => r.content[0].text;
	const modes = (h) => h.emitted.filter(([c]) => c === "lets-code:mode").map(([, x]) => x);
	// mandate on: the menu lists the modes, the current one marked; a pick switches
	const h = await load({}, { answers: [pick("ask")], tools: ["read", "bash", "edit", "write", "grep", "find", "ls", "subagent", "mode"] }); const d = repo(); await h.start(d);
	await h.commands.mode.handler("", h.ctx(d));
	t("/mode menu: the modes with a line each, the current marked", h.options[0], ["● auto — everything runs; only protected paths are refused", "  ask — confirms sudo, recursive deletes, installs and writes outside the project", "  plan — read-only: explores, then writes a numbered plan you approve", "  orchestration — plans and hands every change to experts and subagents, has every delivery reviewed; changes no file itself", "  yolo — no rails at all"]);
	t("/mode menu: a pick switches", modes(h).at(-1)?.role, "ask");
	// the agent asks: out of plan once the changes are approved
	await h.commands.mode.handler("plan", h.ctx(d));
	t("mode tool: stays active in plan", h.tools().includes("mode"), true);
	t("mode tool: not refused in plan", await h.call(d, "mode", { to: "ask", reason: "x" }), undefined);
	t("plan: a refused write points at the mode tool", /mode tool/.test((await h.call(d, "write", { path: join(d, "src/b.txt") }))?.reason ?? ""), true);
	// the default: asked first, the user confirms or declines
	const h2 = await load({}, { answers: ["Stay in plan", "Switch to auto", "Switch to orchestration"], tools: ["read", "bash", "edit", "write", "grep", "find", "ls", "mode"] }); await h2.start(d);
	await h2.commands.mode.handler("plan", h2.ctx(d));
	const no = await run(h2, d, { to: "auto", reason: "You approved the change." });
	t("mode tool: the user sees the switch and the reason", [h2.selects.at(-1), h2.options.at(-1)], ["The agent asks to switch mode: plan → auto\nYou approved the change.", ["Switch to auto", "Stay in plan"]]);
	t("mode tool: declined, still plan", [/kept plan mode/.test(text(no)), blocked(await h2.call(d, "write", { path: join(d, "src/b.txt") }))], [true, true]);
	const yes = await run(h2, d, { to: "auto", reason: "You approved the change." });
	t("mode tool: confirmed, out of plan, writing open, no plan run", [/^Mode is now auto/.test(text(yes)), /Writing is open again/.test(text(yes)), await h2.call(d, "write", { path: join(d, "src/b.txt") }), h2.tools().includes("edit"), h2.emitted.filter(([c]) => c === "user").length], [true, true, undefined, true, 0]);
	const o = await run(h2, d, { to: "orchestration", reason: "A long, multi-part task." });
	t("mode tool: the new role's prompt in the result", [/Orchestration mode/.test(text(o)), modes(h2).at(-1)?.role], [true, "orchestration"]);
	t("mode tool: yolo is the user's to pick", [(await run(h2, d, { to: "yolo", reason: "faster" })).isError, h2.selects.length], [true, 3]);
	t("mode tool: an unknown mode", (await run(h2, d, { to: "nope", reason: "" })).isError, true);
	t("mode tool: the mode it is in", text(await run(h2, d, { to: "orchestration", reason: "" })), "The session is in orchestration mode already.");
	const nu = await load({}, { ui: false }); await nu.start(d);
	t("mode tool: no UI, refused", (await run(nu, d, { to: "plan", reason: "" })).isError, true);
	const c = await load({ LETS_CODE_SUBAGENT_DEPTH: "1" });
	t("mode tool: none in a subagent", "mode" in c.toolDefs, false);
	// mandate off: the menu has off and the dormant modes there are
	delete process.env.LETS_CODE_MANDATE_ON; process.env.LETS_CODE_PLAN_ON = "1";
	const f = await load({}, { answers: [pick("plan"), "Switch to auto"] }); await f.start(d);
	await f.commands.mode.handler("", f.ctx(d));
	t("mandate off: the menu is yolo, auto and plan", f.options[0], ["● yolo — no rails at all", "  auto — everything runs; only protected paths are refused", "  plan — read-only: explores, then writes a numbered plan you approve"]);
	t("mandate off: a pick enters plan", blocked(await f.call(d, "write", { path: join(d, "src/b.txt") })), true);
	t("mandate off: the tool may not ask for yolo", (await run(f, d, { to: "yolo", reason: "" })).isError, true);
	t("mandate off: the tool asks out of plan to auto", [text(await run(f, d, { to: "auto", reason: "Approved." })).startsWith("Mode is now auto"), await f.call(d, "write", { path: join(d, "src/b.txt") })], [true, undefined]);
	t("mandate off, auto: the rails are up (a protected path is refused)", blocked(await f.call(d, "write", { path: join(d, ".env") })), true);
	await f.commands.mode.handler("yolo", f.ctx(d));
	t("mandate off: /mode yolo drops the rails again", await f.call(d, "write", { path: join(d, ".env") }), undefined);
	const fa = await load({}, { answers: [pick("auto")] }); await fa.start(d);
	await fa.commands.mode.handler("", fa.ctx(d));
	t("mandate off: auto picked from the menu", [modes(fa).at(-1)?.role, blocked(await fa.call(d, "write", { path: join(d, ".env") }))], ["auto", true]);
	await fa.commands.mode.handler("off", fa.ctx(d));
	t("mandate off: 'off' is no mode any more (yolo is)", [fa.notices.some((x) => /unknown mode 'off'/.test(x)), modes(fa).at(-1)?.role], [true, "auto"]);
	delete process.env.LETS_CODE_PLAN_ON; process.env.LETS_CODE_MANDATE_ON = "1";
	// LETS_CODE_MODE_SWITCH=auto: switched without asking, the user told
	process.env.LETS_CODE_MODE_SWITCH = "auto";
	const b = await load({}, { ui: true }); await b.start(d);
	await b.commands.mode.handler("plan", b.ctx(d));
	const n0 = b.selects.length;
	const sw = await run(b, d, { to: "auto", reason: "Approved." });
	t("without asking: no dialog, switched, the user told", [b.selects.length - n0, /^Mode is now auto/.test(text(sw)), b.notices.some((m) => /The model switched mode: plan → auto \(Approved\.\)/.test(m))], [0, true, true]);
	t("without asking: still never yolo", (await run(b, d, { to: "yolo", reason: "" })).isError, true);
	const nu2 = await load({}, { ui: false }); await nu2.start(d);
	t("without asking: no UI needed", text(await run(nu2, d, { to: "plan", reason: "" })).startsWith("Mode is now plan"), true);
	delete process.env.LETS_CODE_MODE_SWITCH;
	process.env.LETS_CODE_MODE_SWITCH = "yes";
	const gb = await load({}, { answers: ["Stay in plan"] }); await gb.start(d);
	await gb.commands.mode.handler("plan", gb.ctx(d));
	t("LETS_CODE_MODE_SWITCH=yes (not auto): asked first", [text(await run(gb, d, { to: "auto", reason: "" })).includes("kept plan mode"), gb.selects.at(-1)?.startsWith("The agent asks to switch mode")], [true, true]);
	delete process.env.LETS_CODE_MODE_SWITCH;
	t("without asking: nothing saved", existsSync(join(agentDir, "lets-code-state.json")) && /modeSwitch/.test(readFileSync(join(agentDir, "lets-code-state.json"), "utf8")), false);
}
// --- mandate on: plan goes back to the mode it was entered from
{
	const PLAN = "Plan:\n1. Fix it";
	const h = await load({ LETS_CODE_MODE: "ask" }, { answers: ["Execute the plan"] }); const d = repo(); await h.start(d);
	const role = () => h.emitted.filter(([c]) => c === "lets-code:mode").at(-1)?.[1]?.role;
	await h.shortcuts["ctrl+alt+p"].handler(h.ctx(d));
	t("mandate: ctrl+alt+p enters plan", role(), "plan");
	await h.handlers.agent_end({ type: "agent_end", messages: [{ role: "assistant", content: [{ type: "text", text: PLAN }], stopReason: "stop" }] }, h.ctx(d));
	t("mandate: Execute goes back to ask, not auto", role(), "ask");
	t("mandate: execute message sent", h.emitted.at(-1)?.[0], "user");
	await h.commands.mode.handler("plan", h.ctx(d)); await h.commands.plan.handler("", h.ctx(d));
	t("mandate: /mode plan then /plan: back to ask", role(), "ask");
	const a = await load({ LETS_CODE_MODE: "plan" }); await a.start(d); await a.commands.plan.handler("", a.ctx(d));
	t("mandate: started in plan, /plan leaves to the default", a.emitted.filter(([c]) => c === "lets-code:mode").at(-1)?.[1]?.role, "auto");
	// the heading forms a model writes
	const forms = { "## Plan": "## Plan\n1. a", "### Plan:": "### Plan:\n1. a", "**Plan**:": "**Plan**:\n1. a", "**Plan:**": "**Plan:**\n1. a", "**Plan** alone": "**Plan**\n1. a" };
	for (const [name, text] of Object.entries(forms)) {
		const f = await load({ LETS_CODE_MODE: "plan" }, { answers: ["Stay in plan mode"] }); await f.start(d);
		await f.handlers.agent_end({ type: "agent_end", messages: [{ role: "assistant", content: [{ type: "text", text: `Read it.\n\n${text}` }], stopReason: "stop" }] }, f.ctx(d));
		t(`a plan under "${name}" is asked about`, f.selects.length, 1);
	}
	const no = await load({ LETS_CODE_MODE: "plan" }); await no.start(d);
	await no.handlers.agent_end({ type: "agent_end", messages: [{ role: "assistant", content: [{ type: "text", text: "Planning to look at x next.\nThe plan is unclear." }], stopReason: "stop" }] }, no.ctx(d));
	t("prose that mentions a plan: no dialog", no.selects.length, 0);
}
// --- tools across roles: each allowlist from the saved set; late tools survive
{
	const h = await load({ LETS_CODE_MODE: "auto" }, { tools: ["read", "bash", "edit", "write", "grep", "find", "ls", "subagent", "codemode"] }); const d = repo(); await h.start(d);
	await h.commands.mode.handler("orchestrator", h.ctx(d));
	t("orchestration: no codemode", h.tools().includes("codemode"), false);
	await h.commands.plan.handler("", h.ctx(d));
	t("orchestration -> plan: codemode back (plan allows it)", h.tools().includes("codemode"), true);
	h.addTool("mcp__late__x");
	await h.commands.mode.handler("developer", h.ctx(d));
	t("plan -> developer: edit and write back", ["edit", "write"].every((x) => h.tools().includes(x)), true);
	await h.commands.mode.handler("auto", h.ctx(d));
	t("back to auto: everything from before, and the late tool", ["read", "bash", "edit", "write", "grep", "find", "ls", "subagent", "codemode", "mcp__late__x"].every((x) => h.tools().includes(x)), true);
}
// --- pi's project_trust is a vote taken before the decision ({trusted: yes|no|undecided});
// a handler that returns nothing makes pi warn at every launch in a project with .pi resources
{
	const h = await load({});
	const vote = h.handlers.project_trust ? await h.handlers.project_trust({ type: "project_trust", cwd: work }, { cwd: work, mode: "tui", hasUI: true, ui: {} }) : { trusted: "undecided" };
	t("project_trust: no handler, or a valid vote", ["yes", "no", "undecided"].includes(vote?.trusted), true);
}
// --- Windows forms of commands (harmless elsewhere)
{
	const { mod } = await load({});
	const { classify } = mod;
	const ask = { bash: { "*": "allow", privileged: "ask", destructive: "ask", "package-install": "ask", "network-exec": "ask" } };
	for (const c of ["rd /s /q build", "rmdir /S dist", "del /s *.tmp", `cmd /c "rd /s /q build"`, "Remove-Item -Recurse -Force build", `powershell -Command "Remove-Item build -Recurse"`, "pwsh -c rm -r build"])
		t(`destructive: ${c}`, classify(c, ask).group, "destructive");
	for (const c of ["py -3 -m pip install pytest", "python.exe -m pip install x", "C:\\Python313\\python.exe -m pip install x", "pip.exe install x", "npm.cmd install x", "winget install Python.Python.3.13"])
		t(`package-install: ${c}`, classify(c, ask).group, "package-install");
	t("not destructive: del one file, rm a name with -r in it", [classify("del notes.txt", ask).group, classify("rm build-r.txt", ask).group], ["", ""]);
}
// --- Windows paths (process.platform faked as win32): Git Bash's /c/x, /tmp/x and
// ~ are mapped to Windows paths, compared without case, globbed with "/"
{
	const { mod } = await load({});
	const { canonical, inScope, isProtected, classify, redirectTargets } = mod;
	const real = Object.getOwnPropertyDescriptor(process, "platform");
	Object.defineProperty(process, "platform", { value: "win32" });
	try {
		// a model on Windows may write C:\x\y unquoted: Git Bash reads C:xy
		t("win: a redirect to C:\\x\\y.txt, as written and as bash reads it", redirectTargets("node a.js > C:\\x\\y.txt"), ["C:\\x\\y.txt", "C:xy.txt"]);
		t("win: a quoted one as written", redirectTargets("node a.js > 'C:\\x\\y.txt'"), ["C:\\x\\y.txt"]);
		const browser = { bash: { "*": "allow", "browser-direct": "deny" }, groups: { "browser-direct": ["researcher/browser-profile"] } };
		t("win: a pattern written with / matches a backslash path", classify("cat C:\\a\\researcher\\browser-profile\\x", browser).decision, "deny");
		t("win: /c/x is C:\\x", canonical("/c/proj/src/a.txt", "C:\\proj"), "C:\\proj\\src\\a.txt");
		t("win: relative and forward slashes", canonical("src/../src/b.txt", "C:/proj"), "C:\\proj\\src\\b.txt");
		t("win: a top-level name keeps its first letter", canonical("D:\\newdir\\x", "C:\\proj"), "D:\\newdir\\x");
		t("win: in the project, any case or form", ["/c/Proj/src/x", "C:/proj/src/x", "c:\\PROJ\\x", "src\\y"].map((p) => inScope(p, ["."], "C:\\proj")), [true, true, true, true]);
		t("win: outside the project", ["D:/other/x", "/d/proj/x", "C:\\project2\\x", "C:\\"].map((p) => inScope(p, ["."], "C:\\proj")), [false, false, false, false]);
		t("win: glob scopes match backslash paths", [inScope("C:\\proj\\src\\deep\\a.ts", ["src/**/*.ts"], "C:\\proj"), inScope("C:\\proj\\src\\a.js", ["src/**/*.ts"], "C:\\proj")], [true, false]);
		t("win: /tmp writes are in the temp-dir scope", [inScope("/tmp/x/y.txt", [tmpdir()], "C:\\proj"), inScope("/c/proj/y.txt", [tmpdir()], "C:\\proj")], [true, false]);
		t("win: protected names without case", [isProtected("C:\\proj\\.ENV", {}, "C:\\proj"), isProtected("/c/proj/.Git/config", {}, "C:\\proj"), isProtected("C:\\proj\\keys\\x.PEM", {}, "C:\\proj"), isProtected("C:\\proj\\src\\a.ts", {}, "C:\\proj")], [true, true, true, false]);
	} finally { Object.defineProperty(process, "platform", real); delete globalThis.__lcwBash; }
	// off Windows (faked so on a Windows machine)
	Object.defineProperty(process, "platform", { value: process.platform === "win32" ? "linux" : process.platform });
	try {
		if (real.value !== "win32") t("posix unchanged: /c/x is a plain path", canonical("/c/proj/x", "/"), "/c/proj/x");   // (on Windows the file system is not posix's: / is C:\)
		t("posix unchanged: a backslash is no separator", redirectTargets("node a.js > C:\\x\\y.txt"), ["C:\\x\\y.txt"]);
	} finally { Object.defineProperty(process, "platform", real); }
}
// --- #132: the mode is the session's. pi loads the module again on every
// session switch (the subagent view, /resume, /fork) and on /reload; the mode,
// where it came from, the tools it leaves and the session's grants come back
{
	delete process.env.LETS_CODE_MANDATE_ON; process.env.LETS_CODE_PLAN_ON = "1"; process.env.LETS_CODE_ORCHESTRATOR_ON = "1";
	const d = repo(), sess = join(work, "sessions"), F = join(sess, "main.jsonl"), G = join(sess, "other.jsonl");
	const copy = join(agentDir, "lets-code-runs", "s1", "r1.view.jsonl");
	const tools = ["read", "bash", "edit", "write", "grep", "find", "ls", "subagent", "mode"];
	const modes = (h) => h.emitted.filter(([c]) => c === "lets-code:mode").map(([, x]) => x);
	const now = async (h) => text(await h.toolDefs.mode.execute("m", { to: "orchestration" }, undefined, undefined, h.ctx(d)));
	const text = (r) => r?.content?.[0]?.text ?? "";
	const open = async (file, reason, o = {}) => { const h = await load({}, { tools, again: true, file, ...o }); await h.start(d, { reason, ...(o.prev ? { previousSessionFile: o.prev } : {}) }); return h; };
	const main = await load({}, { tools, file: F }); await main.start(d, { reason: "startup" });
	await main.commands.orchestration.handler("", main.ctx(d));
	// happy: into a subagent's session (the view's copy) and back: still orchestration
	const v = await open(copy, "resume");
	t("#132 the view's copy: the main session's mode", [blocked(await v.call(d, "write", { path: join(d, "src/b.txt") })), v.tools().includes("write")], [true, false]);
	const back = await open(F, "resume");
	t("#132 back in the main session: still orchestration (was yolo)", /already/.test(await now(back)) && /orchestration/.test(await now(back)), true);
	t("#132 back: writes refused, edit and write off again, the mode tool kept", [blocked(await back.call(d, "write", { path: join(d, "src/b.txt") })), back.tools().includes("write"), back.tools().includes("mode")], [true, false, true]);
	t("#132 back: the mode announced (sandbox, Claude Code hooks)", modes(back).at(-1)?.role, "orchestration");
	// negative: a fresh process (a new launch) starts at the launch's mode, as before
	const fresh = await load({}, { tools, file: F }); await fresh.start(d, { reason: "startup" });
	t("#132 a new launch: the launch's mode (unrestricted)", [await fresh.call(d, "write", { path: join(d, "src/b.txt") }), fresh.tools().includes("write")], [undefined, true]);
	// happy: /reload in plan entered from orchestration: plan, and /plan goes back to orchestration
	const p1 = await load({}, { tools, file: F }); await p1.start(d, { reason: "startup" });
	await p1.commands.orchestration.handler("", p1.ctx(d)); await p1.commands.plan.handler("", p1.ctx(d));
	const p2 = await open(F, "reload");
	t("#132 /reload in plan: plan (was yolo)", [modes(p2).at(-1)?.role, p2.tools().includes("write"), p2.tools().includes("mode")], ["plan", false, true]);
	await p2.commands.plan.handler("", p2.ctx(d));
	t("#132 /reload: leaving plan goes back where it was entered from (orchestration)", modes(p2).at(-1)?.role, "orchestration");
	// /resume of another session: that session's (the default, never set); back: this one's
	const other = await open(G, "resume");
	t("#132 /resume another session: its own mode (unrestricted)", await other.call(d, "write", { path: join(d, "src/b.txt") }), undefined);
	const again = await open(F, "resume");
	t("#132 /resume back: orchestration again", modes(again).at(-1)?.role, "orchestration");
	// /fork takes the mode of the session it was forked from; /new starts at the launch's
	const fk = await open(join(sess, "fork.jsonl"), "fork", { prev: F });
	t("#132 /fork: the mode of the session forked from", modes(fk).at(-1)?.role, "orchestration");
	const nw = await open(join(sess, "new.jsonl"), "new", { prev: F });
	t("#132 /new: the launch's mode", [await nw.call(d, "write", { path: join(d, "src/b.txt") }), nw.tools().includes("write")], [undefined, true]);
	// --no-session: no file; a session is kept by its id, so /new does not take the last one's mode
	const ns = await load({}, { tools, file: undefined, id: "mem-1" }); await ns.start(d, { reason: "startup" });
	await ns.commands.plan.handler("", ns.ctx(d));
	const nsNew = await load({}, { tools, again: true, id: "mem-2" }); await nsNew.start(d, { reason: "new" });
	t("#132 --no-session, /new: the launch's mode, not the last session's plan", [modes(nsNew).at(-1)?.role, nsNew.tools().includes("write")], [undefined, true]);
	const nsBack = await load({}, { tools, again: true, id: "mem-1" }); await nsBack.start(d, { reason: "reload" });
	t("#132 --no-session, /reload: its own plan again (kept by id)", modes(nsBack).at(-1)?.role, "plan");
	const nsNone = await load({}, { tools, again: true }); await nsNone.start(d, { reason: "new" });
	t("#132 no file and no id: nothing taken up", nsNone.tools().includes("write"), true);
	delete process.env.LETS_CODE_PLAN_ON; delete process.env.LETS_CODE_ORCHESTRATOR_ON; process.env.LETS_CODE_MANDATE_ON = "1";
	// --no-session grants: not carried into /new
	const g1 = await load({ LETS_CODE_MODE: "ask" }, { tools, id: "mem-3", answers: ["Allow for this session"] }); await g1.start(d, { reason: "startup" });
	await g1.call(d, "bash", { command: "sudo ls" });
	const g2 = await load({ LETS_CODE_MODE: "ask" }, { tools, again: true, id: "mem-4" }); await g2.start(d, { reason: "new" });
	t("#132 --no-session, /new: the last session's grants do not carry over", blocked(await g2.call(d, "bash", { command: "sudo id" })), true);
	// mandate on: a mode picked in the session wins over the launch's (LETS_CODE_MODE) after a switch
	const m1 = await load({ LETS_CODE_MODE: "ask" }, { tools, file: F }); await m1.start(d, { reason: "startup" });
	await m1.commands.mode.handler("plan", m1.ctx(d));
	const m2 = await load({ LETS_CODE_MODE: "ask" }, { tools, again: true, file: F, answers: ["Allow for this session"] }); await m2.start(d, { reason: "resume" });
	t("#132 mandate on: plan kept over the launch's ask", [modes(m2).at(-1)?.role, m2.tools().includes("write")], ["plan", false]);
	// the session's grants ("Allow for this session") hold after a switch: no second question
	await m2.commands.mode.handler("ask", m2.ctx(d));
	t("#132 ask: allowed for the session", await m2.call(d, "bash", { command: "sudo ls" }), undefined);
	const m3 = await load({ LETS_CODE_MODE: "ask" }, { tools, again: true, file: F }); await m3.start(d, { reason: "resume" });
	t("#132 ask: the grant holds after a switch (no answers left: a question would deny)", [await m3.call(d, "bash", { command: "sudo id" }), m3.selects.length], [undefined, 0]);
	const m4 = await load({ LETS_CODE_MODE: "ask" }, { tools, again: true, file: G }); await m4.start(d, { reason: "resume" });
	t("#132 ask: another session has no grant of this one's", blocked(await m4.call(d, "bash", { command: "sudo id" })), true);
}
// --- the mode in the session file: a session resumed after a restart (-c, -r,
// --session) comes back in its own mode; a mode named on the command line
// (LETS_CODE_PIN_MODE) wins; view copies, subagents and --no-mandate untouched
{
	const d = repo(), sess = join(work, "sessions"), F = join(sess, "resumed.jsonl");
	const tools = ["read", "bash", "edit", "write", "grep", "find", "ls", "subagent", "mode"];
	const modes = (h) => h.emitted.filter(([c]) => c === "lets-code:mode").map(([, x]) => x);
	const records = (h) => h.appended.filter(([type]) => type === "lets-code-mode").map(([, x]) => x);
	const fileOf = (...hs) => [{ type: "message" }, ...hs.flatMap((h) => h.appended.map(([customType, data]) => ({ type: "custom", customType, data })))];
	const write = (h) => h.call(d, "write", { path: join(d, "src/b.txt") });
	const { mod } = await load({});
	t("resume: savedMode: the last record, the old name mapped", mod.savedMode([{ type: "custom", customType: "lets-code-mode", data: { on: true, mode: "plan" } }, { type: "message" }, { type: "custom", customType: "lets-code-mode", data: { on: true, mode: "orchestrator", before: "", planFrom: "" } }, { type: "custom", customType: "lets-code-plan", data: {} }]), { on: true, mode: "orchestration", before: "", planFrom: "" });
	t("resume: savedMode: none", mod.savedMode([{ type: "message" }]), undefined);
	delete process.env.LETS_CODE_MANDATE_ON; process.env.LETS_CODE_PLAN_ON = "1"; process.env.LETS_CODE_ORCHESTRATOR_ON = "1";
	// a new session in the dormant default writes nothing; /orchestration writes the mode
	const a = await load({}, { tools, file: F, branch: [] }); await a.start(d, { reason: "startup" });
	t("resume: a new session left in the default: no record", records(a), []);
	await a.commands.orchestration.handler("", a.ctx(d));
	t("resume: /orchestration written to the session file", records(a), [{ on: true, mode: "orchestration", before: "", planFrom: "" }]);
	// a new process (lets-code -c): orchestration again, writes refused, said once
	const b = await load({}, { tools, file: F, branch: fileOf(a) }); await b.start(d, { reason: "startup" });
	t("resume: after a restart, the session's orchestration (was yolo)", [modes(b).at(-1)?.role, blocked(await write(b)), b.tools().includes("write")], ["orchestration", true, false]);
	t("resume: the user is told", b.notices.some((m) => /mode: orchestration \(this session's mode\)/.test(m)), true);
	t("resume: nothing written again when unchanged", records(b), []);
	// plan entered from orchestration: plan comes back, and leaving it goes back to orchestration
	await b.commands.plan.handler("", b.ctx(d));
	const c = await load({}, { tools, file: F, branch: fileOf(a, b) }); await c.start(d, { reason: "startup" });
	t("resume: plan, entered from orchestration", [modes(c).at(-1)?.role, c.tools().includes("write")], ["plan", false]);
	await c.commands.plan.handler("", c.ctx(d));
	t("resume: leaving plan: back to orchestration", modes(c).at(-1)?.role, "orchestration");
	// the mode left: the record says so, and a restart is unrestricted
	await c.commands.orchestration.handler("", c.ctx(d));
	t("resume: leaving orchestration written", records(c).at(-1)?.on, false);
	const e = await load({}, { tools, file: F, branch: fileOf(a, b, c) }); await e.start(d, { reason: "startup" });
	t("resume: a mode left before the restart stays left", [await write(e), modes(e).at(-1)?.role], [undefined, undefined]);
	// /resume in a process that never had the session: its file's mode
	const r = await load({}, { tools, file: F, branch: fileOf(a) }); await r.start(d, { reason: "resume" });
	t("resume: /resume of a session from an earlier process: its mode", modes(r).at(-1)?.role, "orchestration");
	// a mode this launch does not have (orchestration needs the experts): said, unrestricted
	delete process.env.LETS_CODE_ORCHESTRATOR_ON;
	const n = await load({}, { tools, file: F, branch: fileOf(a) }); await n.start(d, { reason: "startup" });
	t("resume: a mode this launch lacks: unrestricted, with a note", [await write(n), n.notices.some((m) => /was in orchestration mode, which this launch does not have; it starts with no mode$/.test(m))], [undefined, true]);
	t("resume: a mode this launch lacks: the session's mode is not written over", records(n), []);
	process.env.LETS_CODE_ORCHESTRATOR_ON = "1";
	// no UI (print, JSON mode): orchestration is not taken up (its go-nudge would
	// start a factory run no one asked for), nor written over; plan is taken up
	const errs = [], realErr = console.error; console.error = (m) => errs.push(String(m));
	try {
		const p0 = await load({}, { tools, ui: false, file: F, branch: fileOf(a) }); await p0.start(d, { reason: "startup" });
		t("resume: no UI: orchestration not taken up, unrestricted", [await write(p0), modes(p0).at(-1)?.role], [undefined, undefined]);
		t("resume: no UI: said on stderr", errs.some((m) => /was in orchestration mode; without a UI it starts with no mode \(--orchestration starts it in orchestration\)/.test(m)), true);
		const ev = { message: { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "plan mode? no, yolo" }] } };
		t("resume: no UI: no go-nudge after a turn", await p0.handlers.turn_end(ev), undefined);
		t("resume: no UI: the session's orchestration not written over", records(p0), []);
		await p0.commands.plan.handler("", p0.ctx(d));
		t("resume: no UI: a real change of mode is written", records(p0).at(-1)?.mode, "plan");
		const p1 = await load({}, { tools, ui: false, file: F, branch: fileOf(a, b) }); await p1.start(d, { reason: "startup" });
		t("resume: no UI: plan (read-only) taken up", [modes(p1).at(-1)?.role, p1.tools().includes("write")], ["plan", false]);
		process.env.LETS_CODE_MANDATE_ON = "1"; delete process.env.LETS_CODE_PLAN_ON;
		const p2 = await load({ LETS_CODE_MODE: "orchestration", LETS_CODE_PIN_MODE: "1" }, { tools, ui: false, file: F, branch: fileOf(a) }); await p2.start(d, { reason: "startup" });
		t("resume: no UI: --orchestration on the command line starts it", modes(p2).at(-1)?.role, "orchestration");
		delete process.env.LETS_CODE_PIN_MODE;
		const p3 = await load({ LETS_CODE_MODE: "ask" }, { tools, ui: false, file: F, branch: fileOf(a) }); await p3.start(d, { reason: "startup" });
		t("resume: no UI, mandate on: the launch's mode, said", [modes(p3).at(-1)?.role, errs.some((m) => /without a UI it starts in ask mode/.test(m))], ["ask", true]);
		delete process.env.LETS_CODE_MANDATE_ON; delete process.env.LETS_CODE_PIN_MODE; process.env.LETS_CODE_PLAN_ON = "1";
	} finally { console.error = realErr; }
	// view copies and subagents: no record read or written
	const copy = join(agentDir, "lets-code-runs", "s9", "r9.view.jsonl");
	const v = await load({}, { tools, file: copy, branch: fileOf(a) }); await v.start(d, { reason: "startup" });
	t("resume: a view copy: not taken from its file", await write(v), undefined);
	await v.commands.plan.handler("", v.ctx(d));
	t("resume: a view copy: nothing written to it", records(v), []);
	delete process.env.LETS_CODE_PLAN_ON; delete process.env.LETS_CODE_ORCHESTRATOR_ON;
	// --no-mandate: no mode at all, whatever the file holds
	const off = await load({ LETS_CODE_MODES_OFF: "1" }, { tools, file: F, branch: fileOf(a) }); await off.start(d, { reason: "startup" });
	t("resume: --no-mandate: no mode, no rails, nothing written", [typeof off.handlers.tool_call, records(off), modes(off).length], ["undefined", [], 0]);
	delete process.env.LETS_CODE_MODES_OFF;
	// mandate on: the session's mode wins over the config's (LETS_CODE_MODE)...
	process.env.LETS_CODE_MANDATE_ON = "1";
	const m1 = await load({ LETS_CODE_MODE: "ask" }, { tools, file: F, branch: [] }); await m1.start(d, { reason: "startup" });
	await m1.commands.mode.handler("plan", m1.ctx(d));
	const m2 = await load({ LETS_CODE_MODE: "ask" }, { tools, file: F, branch: fileOf(m1) }); await m2.start(d, { reason: "startup" });
	t("resume: mandate on: the session's plan over the config's ask", [modes(m2).at(-1)?.role, m2.tools().includes("write")], ["plan", false]);
	// ...a mode named on the command line wins over the session's, and is written
	const m3 = await load({ LETS_CODE_MODE: "auto", LETS_CODE_PIN_MODE: "1" }, { tools, file: F, branch: fileOf(m1) }); await m3.start(d, { reason: "startup" });
	t("resume: --mandate auto on the command line wins", [modes(m3).at(-1)?.role, m3.tools().includes("write"), records(m3).at(-1)?.mode], ["auto", true, "auto"]);
	// the pin is the launch's: a later /resume in that process takes the session's own
	const m4 = await load({ LETS_CODE_MODE: "auto", LETS_CODE_PIN_MODE: "1" }, { tools, file: join(sess, "other2.jsonl"), branch: fileOf(m1) }); await m4.start(d, { reason: "resume" });
	t("resume: the command line's mode is for the session opened at launch only", modes(m4).at(-1)?.role, "plan");
	delete process.env.LETS_CODE_PIN_MODE;
	// a subagent (depth 1, mandate on) neither reads nor writes the record
	const sub = await load({ LETS_CODE_MODE: "auto", LETS_CODE_SUBAGENT_DEPTH: "1" }, { tools, file: F, branch: fileOf(m1) }); await sub.start(d, { reason: "startup" });
	t("resume: a subagent: its launch's mode, nothing written", [modes(sub).at(-1)?.role, records(sub)], ["auto", []]);
	delete process.env.LETS_CODE_SUBAGENT_DEPTH;
}
t("deny log written", readFileSync(process.env.LETS_CODE_MANDATE_LOG, "utf8").split("\n").filter((l) => l.includes('"deny"')).length > 5, true);

// --- #143 auto-answer: a question the agent's work waits on answers itself after the set time
{
	const h = await load({ LETS_CODE_MODE: "auto" });
	const { askAuto, autoAnswerS, parseAutoAnswer } = h.mod;
	t("auto-answer: parse", ["off", "0", "on", "90", "2m", "3", "x", "90s"].map(parseAutoAnswer), [0, 0, 120, 90, 120, null, null, 90]);
	delete process.env.LETS_CODE_AUTO_ANSWER;
	const calls = [];
	// a fake pi dialog: answers with `a`, or runs out its timeout (undefined), or Esc at once (undefined)
	const ui = (a) => ({ notify: (m) => calls.push(["notify", m]), select: async (title, opts, o) => { calls.push(["select", title, o?.timeout]); if (a === "timeout") { await new Promise((r) => setTimeout(r, o?.timeout ?? 0)); return undefined; } return a === "esc" ? undefined : a; } });
	t("auto-answer off: a plain dialog, no timeout", [await askAuto(ui("B"), "Q", ["A", "B"], "A"), calls.at(-1)], ["B", ["select", "Q", undefined]]);
	process.env.LETS_CODE_AUTO_ANSWER = "5";
	t("auto-answer on: the seconds", autoAnswerS(), 5);
	t("auto-answer on: the user's answer stands", [await askAuto(ui("B"), "Q", ["A", "B"], "A"), calls.at(-1)], ["B", ["select", "Q\n\nNo answer in 5s: A", 5000]]);
	t("auto-answer on: Esc is still Esc", await askAuto(ui("esc"), "Q", ["A", "B"], "A"), undefined);
	process.env.LETS_CODE_AUTO_ANSWER = "1";   // below the command's minimum: only the env is read here, so the test is quick
	t("auto-answer on: no answer in time takes the set one, with a notice", [await askAuto(ui("timeout"), "Q", ["A", "B"], "A"), calls.at(-1)[0]], ["A", "notify"]);
	t("auto-answer on: an answer not among the options: a plain dialog", [await askAuto(ui("B"), "Q", ["A", "B"], "C"), calls.at(-1)[2]], ["B", undefined]);
	delete process.env.LETS_CODE_AUTO_ANSWER;
	const say = [];
	const c = { hasUI: true, ui: { notify: (m) => say.push(m) } };
	await h.commands["auto-answer"].handler("2m", c);
	t("/auto-answer 2m: set on the process, for subagents started after it", [process.env.LETS_CODE_AUTO_ANSWER, /on, after 120s/.test(say.at(-1))], ["120", true]);
	await h.commands["auto-answer"].handler("soon", c);
	t("/auto-answer: a bad value keeps the setting", [process.env.LETS_CODE_AUTO_ANSWER, /Usage/.test(say.at(-1))], ["120", true]);
	await h.commands["auto-answer"].handler("off", c);
	t("/auto-answer off", [autoAnswerS(), /auto-answer: off/.test(say.at(-1))], [0, true]);
	delete process.env.LETS_CODE_AUTO_ANSWER;
	t("/auto-answer: none in a subagent", "auto-answer" in (await load({ LETS_CODE_MODE: "auto", LETS_CODE_SUBAGENT_DEPTH: "1" })).commands, false);
}

rmSync(work, { recursive: true, force: true });
console.log(`\n${n} checks, ${fail ? "FAILURES" : "all passed"}`);
process.exit(fail);
