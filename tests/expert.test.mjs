#!/usr/bin/env node
// Unit test for the experts extension that lets-code writes
// (~/.pi/agent/extensions/lets-code/experts.ts), with the subagents
// module next to it (its runner and agent files). Loads both with a fake pi
// API, a fake UI and a fake `pi` binary on PATH. Needs Node >= 22.6.
//
//   tests/experts.test.mjs [path/to/lets-code/experts.ts]
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, realpathSync, rmSync, chmodSync, readdirSync, existsSync, statSync, symlinkSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";

const extPath = process.argv[2] ?? join(homedir(), ".pi/agent/extensions/lets-code/experts.ts");
const subPath = join(dirname(extPath), "subagents.ts");
const work = realpathSync(mkdtempSync(join(tmpdir(), "expert-test-")));
process.on("exit", () => rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
const agentDir = join(work, "agent"); const ext = join(agentDir, "extensions"); mkdirSync(ext, { recursive: true }); mkdirSync(join(agentDir, "agents"));
const bin = join(work, "bin"); mkdirSync(bin);
process.env.PI_CODING_AGENT_DIR = agentDir;
process.env.LETS_CODE_SUBAGENTS_ON = "1";
process.env.LETS_CODE_EXPERTS_ON = "1";
process.env.LETS_CODE_MODEL = "test-model";
process.env.PATH = `${bin}${delimiter}${process.env.PATH}`;
const W = process.platform === "win32";
// on Windows a shebang script on PATH is no program: the extension starts pi as LETS_CODE_PI says
if (W) process.env.LETS_CODE_PI = JSON.stringify([process.execPath, join(bin, "pi")]);
for (const k of ["LETS_CODE_SUBAGENT_DEPTH", "LETS_CODE_ROLE", "LETS_CODE_MODE"]) delete process.env[k];

// fake pi in RPC mode: records argv and the first prompt (the task), replies with it
writeFileSync(join(bin, "pi"), `#!/usr/bin/env node
const fs = require("fs"); const path = require("path");
const id = Date.now() + "-" + Math.random().toString(36).slice(2);
fs.appendFileSync(path.join(process.env.FAKE_PI_DIR, "..", "pids"), process.pid + "\\n");   // for the end of the test to wait on
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
let buf = "", first = true;
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => {
  buf += d;
  for (let i = buf.indexOf("\\n"); i >= 0; i = buf.indexOf("\\n")) {
    const c = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    if (c.type !== "prompt") { out({ type: "response", id: c.id, command: c.type, success: true }); continue; }
    if (first) { first = false; fs.writeFileSync(path.join(process.env.FAKE_PI_DIR, "call-" + id + ".json"), JSON.stringify({ argv: process.argv.slice(2), task: c.message, agentDir: process.env.PI_CODING_AGENT_DIR, depth: process.env.LETS_CODE_SUBAGENT_DEPTH, max: process.env.LETS_CODE_SUBAGENT_MAX_DEPTH, team: process.env.LETS_CODE_EXPERT_TEAM })); }
    out({ type: "response", id: c.id, command: "prompt", success: true, data: { disposition: "started" } });
    fs.appendFileSync(path.join(process.env.FAKE_PI_DIR, "..", "prompts"), JSON.stringify(c.message) + "\\n");
    // a brief that names tool calls (WRITE <path>, RUN, FAIL_WRITE <path>) makes them, on its first turn only
    const tool = (name, args, isError = false) => { const id = name + Math.random(); out({ type: "tool_execution_start", toolCallId: id, toolName: name, args }); out({ type: "tool_execution_end", toolCallId: id, toolName: name, result: { content: [] }, isError }); };
    if (/^Task: /.test(c.message)) for (const m of c.message.matchAll(/\\b(WRITE|RUN|FAIL_WRITE)\\b(?: (\\S+))?/g)) m[1] === "RUN" ? tool("bash", { command: "make" }) : tool(m[1] === "WRITE" ? "write" : "edit", { path: m[2], content: "x" }, m[1] === "FAIL_WRITE");
    out({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: "Result for: " + c.message.replace(/^Task: /, "") }], usage: { input: 10, output: 5 }, stopReason: "stop" } });
    out({ type: "agent_settled" });
  }
});
process.stdin.on("end", () => process.exit(0));
`);
chmodSync(join(bin, "pi"), 0o755);
const fake = join(work, "fake"); mkdirSync(fake); process.env.FAKE_PI_DIR = fake;
const calls = () => readdirSync(fake).filter((f) => f.startsWith("call-")).map((f) => JSON.parse(readFileSync(join(fake, f), "utf8")));
const clearCalls = () => readdirSync(fake).forEach((f) => rmSync(join(fake, f)));

// the agents: two experts usable anywhere, one only on Termux, one that needs its setup, a plain agent
const A = (f, s) => writeFileSync(join(agentDir, "agents", f), s);
A("helper.md", "---\nname: helper\ndescription: Answers questions about artifacts\ntools: read, bash\nexpert: true\nuse_for: questions about artifacts\njob: Looks into a built artifact and answers one question\nbrief:\n  - target (required): absolute path or URL of the artifact\n  - question (required): what to find out\n  - purpose: what the answer is for\n---\nYou help.\n");
A("phone.md", "---\nname: phone\ndescription: Phone tasks\nexpert: true\nplatform: termux\ndispatch_rule: Phone actions go to expert phone.\nbrief:\n  - goal (required): the user's goal, verbatim\n---\nYou use the phone.\n");
A("tool.md", "---\nname: tool\ndescription: Needs a runtime\nexpert: true\nrequires: rt/ready\nsetup: rt/setup.sh\nsetup_note: installs the runtime\n---\nYou use the runtime.\n");
A("scout.md", "---\nname: scout\ndescription: finds things\n---\nYou look around.\n");
mkdirSync(join(agentDir, "rt"));
writeFileSync(join(agentDir, "rt", "setup.sh"), "echo 'installing the runtime ...' >&2\ntouch \"$(dirname \"$0\")/ready\"\necho 'tool: install the companion app yourself.'\n");

// typebox comes from the pi host; point the temp copies at pi's own, or a stub (CI)
{
	let piRoot = "";
	try { piRoot = join(execFileSync("npm", ["root", "-g"], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(), "@earendil-works", "pi-coding-agent"); } catch { /* no npm */ }
	const tb = piRoot ? [join(piRoot, "node_modules", "typebox"), join(piRoot, "..", "..", "typebox")].find((p) => existsSync(p)) : undefined;
	const nm = join(ext, "node_modules", "typebox"); mkdirSync(nm, { recursive: true });
	if (tb) { rmSync(nm, { recursive: true }); symlinkSync(tb, nm); }
	else {
		writeFileSync(join(nm, "package.json"), JSON.stringify({ name: "typebox", type: "module", main: "index.js" }));
		writeFileSync(join(nm, "index.js"), "export const Type = { Object: (p, o) => ({ type: 'object', properties: p, ...o }), String: (o) => ({ type: 'string', ...o }), Number: (o) => ({ type: 'number', ...o }), Array: (i, o) => ({ type: 'array', items: i, ...o }), Optional: (x) => ({ ...x, optional: true }) };\n");
	}
}
const strip = (f) => readFileSync(f, "utf8").replace(/^import type .*$/m, "");
writeFileSync(join(ext, "subagents.ts"), strip(subPath));
const src = strip(extPath);

let fail = 0, n = 0;
const t = (name, got, want) => { n++; const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) { fail = 1; console.log(`FAIL ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); } else console.log(`ok    ${name}`); };
const has = (name, text, part) => t(name, String(text).includes(part) ? part : String(text).slice(0, 400), part);

let loads = 0;
async function load(env = {}) {
	const saved = {};
	for (const [k, v] of Object.entries(env)) { saved[k] = process.env[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v; }
	const f = join(ext, `experts-${loads++}.ts`); writeFileSync(f, src);
	const mod = await import(pathToFileURL(f).href);
	let tool = null; const commands = {}; const handlers = {};
	await mod.default({ registerTool: (d) => { tool = d; }, registerCommand: (name, d) => { commands[name] = d; }, on(ev, h) { handlers[ev] = h; return () => {}; } });
	for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
	return { mod, tool, commands, handlers };
}
// a context: answers = what the confirm dialog says each time (none = no UI)
function ctx(answers) {
	const asked = []; const notes = [];
	return { asked, notes, cwd: work, hasUI: answers !== undefined, ui: { confirm: async (title, msg) => { asked.push(title + "\n" + msg); return answers.shift() ?? false; }, notify: (m) => notes.push(m), setStatus: () => {} } };
}
const run = (tool, params, c) => tool.execute("id", params, undefined, undefined, c);
const out = (r) => r.content.map((c) => c.text).join("\n");
const state = () => JSON.parse(readFileSync(join(agentDir, "lets-code-state.json"), "utf8"));
const onTermux = /\/com\.termux\//.test(process.env.PREFIX ?? "") || existsSync("/data/data/com.termux/files/usr");

// --- switched off: no tool, no tokens
{
	t("off without LETS_CODE_EXPERTS_ON", (await load({ LETS_CODE_EXPERTS_ON: undefined })).tool, null);
	t("off without subagents", (await load({ LETS_CODE_SUBAGENTS_ON: undefined })).tool, null);
	t("a subagent child gets no tool", (await load({ LETS_CODE_SUBAGENT_DEPTH: "1" })).tool, null);
}

// --- what is always in context
writeFileSync(join(agentDir, "lets-code-state.json"), JSON.stringify({ thinkingLevels: { "p/m": "low" }, metrics: true }));
const { tool, commands, mod, handlers } = await load();
{
	// dispatch rules: a section only for usable experts that have one (phone: Termux only)
	const ev = { systemPromptOptions: { sections: { tools: "x" } } };
	await handlers.before_agent_start?.(ev);
	t("dispatch rule: a section only where its expert is usable", ev.systemPromptOptions.sections.lets_code_experts, onTermux ? "Experts (lets-code):\n- Phone actions go to expert phone." : undefined);
	t("dispatch rule: other sections kept", ev.systemPromptOptions.sections.tools, "x");
	t("rulesSection: none -> empty", mod.rulesSection([{ name: "a", expert: {} }]), "");
	t("rulesSection: route false, no rule", mod.rulesSection([{ name: "a", expert: { dispatchRule: "R1", routed: false } }, { name: "c", expert: { dispatchRule: "R2" } }]), "Experts (lets-code):\n- R2");
	t("rulesSection: one line each", mod.rulesSection([{ name: "a", expert: { dispatchRule: "R1" } }, { name: "b", expert: {} }, { name: "c", expert: { dispatchRule: "R2" } }]), "Experts (lets-code):\n- R1\n- R2");
	const names = onTermux ? "helper (questions about artifacts); phone; tool" : "helper (questions about artifacts); tool";
	t("snippet: names usable here, their tasks, the actions", tool.promptSnippet, `expert: these tasks go to the expert named, not done by hand, even quick ones: ${names}. Actions: list | enable | run`);
	t("snippet under 40 words", tool.promptSnippet.split(/\s+/).length <= 40, true);
	t("description under 220 characters", tool.description.length < 220, true);
	t("no guideline (nothing else always on)", tool.promptGuidelines, undefined);
	// many experts: the compact line (keywords, else the first words of use_for)
	const many = Array.from({ length: 20 }, (_, i) => ({ name: `x${i}`, expert: { useFor: "a rather long description of what this one does", keywords: i % 2 ? "kw one" : undefined } }));
	const line = mod.snippet(many);
	t("20 experts: compact line under the budget", [line.length <= mod.LINE_BUDGET + 200, line.includes("x1 (kw one)"), line.includes("x0 (a rather long description…)")], [true, true, true]);
	t("route false: left out of the line", mod.snippet([...many.slice(0, 2), { name: "stage", expert: { useFor: "a pipeline stage", routed: false } }]), mod.snippet(many.slice(0, 2)));
	t("only unrouted experts: a line without entries", mod.snippet([{ name: "stage", expert: { useFor: "x", routed: false } }]), "expert: experts run by name; list shows them. Actions: list | enable | run");
	t("2 experts: full use_for", mod.snippet(many.slice(0, 2)).includes("x0 (a rather long description of what this one does)"), true);
	t("the /experts command", typeof commands.experts?.handler, "function");
}

// --- list: jobs, states, templates; one expert's full template
{
	const l = out(await run(tool, { action: "list" }, ctx([])));
	has("list: job line", l, "- helper: Looks into a built artifact and answers one question");
	has("list: template with required marks", l, "brief: target* (absolute path or URL of the artifact); question* (what to find out); purpose (what the answer is for)");
	has("list: never enabled -> dormant, run asks", l, "[dormant, just run it: the user gets a yes/no dialog to enable it]");
	has("list: setup pending -> not set up", l, "- tool: Needs a runtime [dormant, just run it: the user gets a yes/no dialog to enable it, then it installs the runtime]");
	has("list: no field given -> one required task", l, "brief: task* (the whole task, standing alone)");
	t("list: the plain agent is not an expert", l.includes("scout"), false);
	t("list: platform termux only on Termux", l.includes("- phone:"), onTermux);
	const one = out(await run(tool, { action: "list", name: "helper" }, ctx([])));
	has("list name: required field", one, "- target (required): absolute path or URL of the artifact");
	has("list name: optional field", one, "- purpose: what the answer is for");
	has("list name: call shape", one, 'Call: expert({action: "run", name: "helper", brief: {target: "...", question: "...", purpose: "..."}})');
	t("list name: unknown is an error", (await run(tool, { action: "list", name: "nope" }, ctx([]))).isError, true);
}

// --- run: the brief is checked before anything else
{
	clearCalls(); const c = ctx([true]);
	const r = await run(tool, { action: "run", name: "helper", brief: { target: "/bin/true" } }, c);
	t("missing field: error", r.isError, true);
	has("missing field: names it", out(r), "lacks question");
	has("missing field: returns the template", out(r), "- question (required): what to find out");
	t("missing field: no dialog, no child", [c.asked.length, calls().length], [0, 0]);
	const r2 = await run(tool, { action: "run", name: "helper", brief: "not json" }, ctx([true]));
	has("brief not an object: template", out(r2), "must be an object of the template's fields");
	has("unknown expert", out(await run(tool, { action: "run", name: "nope", brief: {} }, ctx([]))), 'Unknown expert "nope"');
	t("prepareArguments: a JSON string brief becomes the object", tool.prepareArguments({ action: "run", name: "helper", brief: '{"target":"x","question":"y"}' }).brief, { target: "x", question: "y" });
}

// --- enabling needs the user
const brief = { target: "/bin/true", question: "what does --version print", purpose: "a test" };
{
	clearCalls();
	const r = await run(tool, { action: "run", name: "helper", brief }, ctx(undefined));
	t("no UI: refused", r.isError, true);
	has("no UI: says how the user enables it", out(r), "only the user can enable it: /experts enable helper");
	t("no UI: nothing ran", calls().length, 0);
	const c = ctx([false]);
	const r2 = await run(tool, { action: "run", name: "helper", brief }, c);
	has("declined: says so", out(r2), "The user declined to enable the helper expert.");
	t("declined: asked once with the job", [c.asked.length, c.asked[0]?.includes("Looks into a built artifact")], [1, true]);
	const c2 = ctx([true]);
	const r3 = await run(tool, { action: "enable", name: "helper" }, c2);
	has("declined: not asked again in this session", out(r3), "declined the helper expert in this session");
	t("declined: no dialog the second time", c2.asked.length, 0);
	t("declined: not remembered", state().experts, undefined);
}
{
	const fresh = await load();   // a new session
	const c = ctx([true]);
	const r = await run(fresh.tool, { action: "enable", name: "helper" }, c);
	t("enable: the user said yes", [r.isError, out(r)], [false, "The helper expert is enabled."]);
	t("enable: remembered, other keys kept", state(), { thinkingLevels: { "p/m": "low" }, metrics: true, experts: { helper: true } });
	t("enable: state file mode 600 (Windows has no modes: 666)", (statSync(join(agentDir, "lets-code-state.json")).mode & 0o777).toString(8), W ? "666" : "600");
	has("list: enabled", out(await run(fresh.tool, { action: "list" }, ctx([]))), "[enabled]");
}

// --- run: dispatched through the subagents runner with the brief as headings
{
	clearCalls();
	const s2 = await load();   // remembered: no dialog
	const c = ctx([]);
	const r = await run(s2.tool, { action: "run", name: "helper", brief: { ...brief, extra_note: "keep it short" } }, c);
	t("run: no dialog once remembered", c.asked.length, 0);
	t("run: ok", r.isError, false);
	const call = calls()[0]; const task = call?.task ?? "";
	t("run: one child, one level deeper", [calls().length, call?.depth], [1, "1"]);
	has("run: brief heading per field", task, "## Target\n/bin/true\n\n## Question\nwhat does --version print\n\n## Purpose\na test");
	has("run: an extra field comes last", task, "## Extra note\nkeep it short");
	has("run: the agent's own tools", call?.argv.join(" "), "--tools read,bash");
	has("run: rendered like a subagent result", out(r), "## helper — done, 1 turn");
	clearCalls();
	const p = await run(s2.tool, { action: "run", runs: [{ name: "helper", brief }, { name: "helper", brief: { target: "/bin/false", question: "exit code?" } }] }, c);
	t("runs: two children in parallel", [p.isError, calls().length, out(p).split("## helper").length - 1], [false, 2, 2]);
	t("runs: one bad brief stops all", (await run(s2.tool, { action: "run", runs: [{ name: "helper", brief }, { name: "helper", brief: {} }] }, c)).isError, true);
	t("runs: max 8", (await run(s2.tool, { action: "run", runs: Array(9).fill({ name: "helper", brief }) }, c)).isError, true);
}

// --- setup: runs once enabled, then the expert is ready
{
	const s3 = await load();
	const c = ctx([true]);
	const r = await run(s3.tool, { action: "run", name: "tool", brief: { task: "go" } }, c);
	has("setup: the dialog names it", c.asked[0], "Setup: installs the runtime.");
	t("setup: ran, then the child ran", [r.isError, existsSync(join(agentDir, "rt", "ready"))], [false, true]);
	t("setup: remembered after success", state().experts.tool, true);
	// its last stdout line on success: shown to the user and leading the result of the call that ran it
	t("setup note: in the notification", c.notes.some((n) => n === "The tool expert is set up. tool: install the companion app yourself."), true);
	t("setup note: leads the run's result", out(r).split("\n")[0], "Setup: tool: install the companion app yourself.");
	t("setup note: once only", out(await run(s3.tool, { action: "run", name: "tool", brief: { task: "again" } }, ctx([]))).includes("Setup:"), false);
	has("setup: list says enabled", out(await run(s3.tool, { action: "list" }, ctx([]))), "- tool: Needs a runtime [enabled]");
	// a setup that fails: a note, not remembered
	rmSync(join(agentDir, "rt", "ready")); writeFileSync(join(agentDir, "rt", "setup.sh"), "echo 'npm not found; run: npm install'; exit 2\n");
	writeFileSync(join(agentDir, "lets-code-state.json"), JSON.stringify({ experts: { ...state().experts, tool: false } }));   // dormant again
	const s4 = await load();
	const r2 = await run(s4.tool, { action: "run", name: "tool", brief: { task: "go" } }, ctx([true]));
	t("setup fails: error with the script's note", [r2.isError, out(r2)], [true, "Setting up the tool expert failed: npm not found; run: npm install."]);
}

// --- dormant by default; /experts
{
	rmSync(join(agentDir, "lets-code-state.json"));
	t("no per-launch switch any more", mod.launchDecisions, undefined);
	const s6 = await load({ LETS_CODE_EXPERTS_LAUNCH: "helper=1", LETS_CODE_TERMUX: "true", LETS_CODE_REA: "true" });
	const c6 = ctx([false]);
	await run(s6.tool, { action: "run", name: "helper", brief }, c6);
	t("dormant despite old switches in the environment: asks the user", c6.asked.length, 1);
	const notes = []; const cc = { hasUI: true, ui: { notify: (m) => notes.push(m), setStatus: () => {}, confirm: async () => { throw new Error("no dialog for a command"); } } };
	await s6.commands.experts.handler("disable helper", cc);
	t("/experts disable: remembered false", [state().experts.helper, notes[notes.length - 1]], [false, "The helper expert is dormant again (remembered)."]);
	has("/experts list: one line per expert, dormant mark", (await s6.commands.experts.handler("list", cc), notes[notes.length - 1]), "○ helper");
	t("/experts list: every line fits the terminal", notes[notes.length - 1].split("\n").every((l) => l.length <= (process.stdout.columns || 80) - 3), true);
	has("/experts list: declined shown plainly", notes[notes.length - 1], "dormant, declined in this session");
	t("/experts list: no tool wording", /just run it|action: "run"/.test(notes[notes.length - 1]), false);
	await s6.commands.experts.handler("helper", cc);
	has("/experts <name>: details with the brief", notes[notes.length - 1], "\nBrief\n  target    required");
	has("/experts <name>: how to enable", notes[notes.length - 1], "/experts enable helper");
	await s6.commands.experts.handler("enable helper", cc);
	t("/experts enable: no dialog, remembered", [notes[notes.length - 1], state().experts.helper], ["The helper expert is enabled (remembered).", true]);
	await s6.commands.experts.handler("enable nope", cc);
	has("/experts enable unknown", notes[notes.length - 1], 'Unknown expert "nope"');
	t("completions", (await s6.commands.experts.getArgumentCompletions("en")).map((x) => x.value), ["enable"]);
	t("completions: a full word offers nothing", (await s6.commands.experts.getArgumentCompletions("list")).length, 0);
	t("completions: names", (await s6.commands.experts.getArgumentCompletions("enable he")).map((x) => x.value), ["enable helper"]);
}

// --- the subagent tool: experts are not listed there, and a call is pointed here
{
	const f = join(ext, "subagents-copy.ts"); writeFileSync(f, readFileSync(join(ext, "subagents.ts")));
	const sub = await import(pathToFileURL(f).href);
	let st = null; sub.default({ registerTool: (d) => { st = d; }, on() { return () => {}; } });
	t("subagent: experts not in its agents", sub.discoverAgents(work, false).map((a) => a.name), ["scout"]);
	t("subagent: description without them", st.description.includes("helper"), false);
	const r = await st.execute("id", { agent: "helper", task: "x" }, undefined, undefined, { cwd: work, isProjectTrusted: false });
	t("subagent: pointed at the expert tool", [r.isError, out(r).startsWith('"helper" is an expert: use expert({action: "run", name: "helper", brief})')], [true, true]);
	// experts off: still not listed, and simply unknown
	const g = join(ext, "subagents-off.ts"); writeFileSync(g, readFileSync(join(ext, "subagents.ts")));
	delete process.env.LETS_CODE_EXPERTS_ON;
	const off = await import(pathToFileURL(g).href); let so = null; off.default({ registerTool: (d) => { so = d; }, on() { return () => {}; } });
	process.env.LETS_CODE_EXPERTS_ON = "1";
	t("experts off: still not in the subagent tool", off.discoverAgents(work, false).map((a) => a.name), ["scout"]);
	has("experts off: a call is an unknown agent", out(await so.execute("id", { agent: "helper", task: "x" }, undefined, undefined, { cwd: work, isProjectTrusted: false })), 'Unknown agent "helper"');
	t("ungated parse keeps a file whose setup has not run", sub.parseAgentFile("---\nname: z\nexpert: true\nrequires: nothing/here\n---\n", "z.md", "user", undefined, false, true)?.expert?.ready, false);
	t("gated parse hides it", sub.parseAgentFile("---\nname: z\nexpert: true\nrequires: nothing/here\n---\n", "z.md", "user"), null);
	t("bad brief item rejects the file", sub.parseAgentFile("---\nname: z\nexpert: true\nbrief:\n  - no colon here\n---\n", "z.md", "user"), null);
	t("setup outside the agent dir rejects the file", sub.parseAgentFile("---\nname: z\nexpert: true\nsetup: /etc/passwd\n---\n", "z.md", "user"), null);
	t("platform", [sub.platformOk(undefined), sub.platformOk(process.platform), sub.platformOk("no-such-os")], [true, true, false]);
}


// the ui-tester expert as lets-code writes it (ui_tester_write_agent): its fields parse,
// its brief has the two required fields, it is listed on Linux, macOS and Windows (not Termux),
// and it is not set up until ui-tester/setup has run
{
	const sub = await import(pathToFileURL(join(ext, "subagents.ts")).href);
	const lc = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "lets-code"), "utf8");
	const from = lc.indexOf("\nui_tester_write_agent() {");
	const body = lc.slice(lc.indexOf("<<'MD'\n", from) + 7, lc.indexOf("\nMD\n", from) + 1);
	const a = sub.parseAgentFile(body, join(agentDir, "agents", "ui-tester.md"), "user", undefined, false, true);
	t("ui-tester: an expert", [a?.name, !!a?.expert], ["ui-tester", true]);
	t("ui-tester: brief", a?.expert?.brief.map((f) => `${f.name}${f.required ? "*" : ""}`), ["target*", "platform", "goal*", "how_to_run", "scope", "constraints"]);
	t("ui-tester: no agent dir of its own; its prompt", [a?.agentDir, a?.appendPrompt, a?.timeout], [undefined, join(agentDir, "ui-tester", "prompt.md"), undefined]);
	t("ui-tester: setup under the agent dir", a?.expert?.setup, join(agentDir, "ui-tester", "setup"));
	t("ui-tester: not set up before its setup", a?.expert?.ready, false);
	t("ui-tester: Linux, macOS and Windows only (not Termux: process.platform android)", [sub.platformOk(a?.expert?.platform), a?.expert?.platform.split(/[,\s]+/).includes("android")], [["linux", "darwin", "win32"].includes(process.platform), false]);
	t("ui-tester: use_for whole in the line", a?.expert?.useFor, body.match(/^use_for: (.*)$/m)[1]);
	t("ui-tester: pi's tools", a?.tools, ["bash", "read", "edit", "write", "grep", "find", "ls"]);
	t("ui-tester: the tester's specialist, not in the main session's line", a?.expert?.routed, false);
}

// the acceptance judge as lets-code writes it (judge_write_agent): ready with
// no setup, on every platform, read-and-run tools only, under the reviewer role
{
	const sub = await import(pathToFileURL(join(ext, "subagents.ts")).href);
	const lc = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "lets-code"), "utf8");
	const from = lc.indexOf("\njudge_write_agent() {");
	const body = lc.slice(lc.indexOf("<<'MD'\n", from) + 7, lc.indexOf("\nMD\n", from) + 1);
	const a = sub.parseAgentFile(body, join(agentDir, "agents", "acceptance-judge.md"), "user", undefined, false, true);
	t("judge: an expert", [a?.name, !!a?.expert], ["acceptance-judge", true]);
	t("judge: brief", a?.expert?.brief.map((f) => `${f.name}${f.required ? "*" : ""}`), ["criteria*", "artifact*", "claim", "how_to_run", "constraints"]);
	t("judge: its prompt, no agent dir", [a?.agentDir, a?.appendPrompt, a?.timeout], [undefined, join(agentDir, "acceptance-judge", "prompt.md"), undefined]);
	t("judge: not ready while its prompt is missing", a?.expert?.ready, existsSync(join(agentDir, "acceptance-judge", "prompt.md")));
	mkdirSync(join(agentDir, "acceptance-judge"), { recursive: true }); writeFileSync(join(agentDir, "acceptance-judge", "prompt.md"), "x");
	const b = sub.parseAgentFile(body, join(agentDir, "agents", "acceptance-judge.md"), "user", undefined, false, true);
	t("judge: ready with its files alone, no setup", [b?.expert?.setup, b?.expert?.ready], [undefined, true]);
	rmSync(join(agentDir, "acceptance-judge"), { recursive: true, force: true });
	t("judge: every platform", [a?.expert?.platform, sub.platformOk(a?.expert?.platform)], [undefined, true]);
	t("judge: read and run, no edit or write", a?.tools, ["read", "bash", "grep", "find", "ls"]);
	t("judge: the reviewer role", a?.role, "reviewer");
	t("judge: use_for whole in the line", a?.expert?.useFor, body.match(/^use_for: (.*)$/m)[1]);
}

// the software factory's experts as lets-code writes them (their packed
// writers): parsed by the real parser, ready with no setup, on every
// platform, least-privilege tools and roles; and the always-on line with
// every built-in stays in its full form (under LINE_BUDGET) on Linux and on
// Termux, so adding them does not shrink the other experts' entries
{
	const sub = await import(pathToFileURL(join(ext, "subagents.ts")).href);
	const lc = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "lets-code"), "utf8");
	const agentOf = (name) => {
		const fn = `\npi_write_${name.replace(/-/g, "_")}() {`, own = `<<'LC_EOF'\n---\n# Written by lets-code (${name})`;   // its writer, or its file inside another's
		const start = (lc.includes(fn) ? lc.indexOf("<<'LC_EOF'\n---\n", lc.indexOf(fn)) : lc.indexOf(own)) + 11;
		return lc.slice(start, lc.indexOf("\nLC_EOF\n", start) + 1);
	};
	const want = {
		developer: { tools: ["read", "bash", "edit", "write", "grep", "find", "ls"], role: "developer", timeout: undefined, brief: ["task*", "criteria", "mode", "plan", "findings", "how_to_run", "constraints"] },
		"expert-reviewer": { tools: ["read", "bash", "grep", "find", "ls"], role: "reviewer", timeout: undefined, brief: ["diff*", "criteria", "context", "previous_findings", "how_to_run", "constraints"] },
		"design-reviewer": { tools: ["read", "bash", "grep", "find", "ls"], role: "reviewer", timeout: undefined, brief: ["diff*", "context", "conventions", "previous_findings", "constraints"] },
		researcher: { tools: ["read", "bash", "grep", "find", "ls"], role: "researcher", timeout: undefined, brief: ["question*", "scope", "criteria", "known", "state"] },
		"video": { tools: ["read", "bash", "grep", "find", "ls"], role: "reviewer", timeout: undefined, brief: ["video*", "task", "claims", "question", "outputs", "options", "pdf", "job"] },
		"fact-checker": { tools: ["read", "bash", "write", "grep", "find", "ls", "expert"], role: "lead", timeout: 7200, brief: ["source*", "focus", "known", "as_of", "limits", "output"] },
		"pdf-proofer": { tools: ["read", "bash", "grep", "find", "ls"], role: "reviewer", timeout: undefined, brief: ["report*", "source*", "previous_findings"] },
		tester: { tools: ["read", "bash", "edit", "write", "grep", "find", "ls", "expert"], role: "tester", timeout: undefined, brief: ["target*", "goal*", "criteria", "how_to_run", "scope", "constraints", "report"] },
		"api-tester": { tools: ["read", "bash", "edit", "write", "grep", "find", "ls"], role: "developer", timeout: undefined, brief: ["target*", "goal*", "spec", "auth", "how_to_run", "scope", "constraints"] },
	};
	const routedNot = ["developer", "api-tester", "pdf-proofer"];
	for (const [name, w] of Object.entries(want)) {
		const body = agentOf(name);
		const a = sub.parseAgentFile(body, join(agentDir, "agents", `${name}.md`), "user", undefined, false, true);
		t(`${name}: an expert`, [a?.name, !!a?.expert], [name, true]);
		t(`${name}: brief`, a?.expert?.brief.map((f) => `${f.name}${f.required ? "*" : ""}`), w.brief);
		t(`${name}: tools, role, timeout`, [a?.tools, a?.role, a?.timeout], [w.tools, w.role, w.timeout]);
		if (name === "researcher") t(`${name}: its browser setup gates it, every platform`, [a?.expert?.ready, /[\\/]researcher[\\/]setup$/.test(String(a?.expert?.setup)), a?.expert?.platform], [false, true, undefined]);
		else if (name === "fact-checker" || name === "pdf-proofer") t(`${name}: ready, no setup, not on Termux`, [a?.expert?.ready, a?.expert?.setup, a?.expert?.platform], [true, undefined, "darwin, linux, win32"]);
		else t(`${name}: ready, no setup, every platform`, [a?.expert?.ready, a?.expert?.setup, a?.expert?.platform], [true, undefined, undefined]);
		t(`${name}: use_for kept`, a?.expert?.useFor, body.match(/^use_for: (.*)$/m)[1]);
		t(`${name}: in the always-on line`, a?.expert?.routed, !routedNot.includes(name));
		t(`${name}: in the line built from it`, mod.snippet([a]).includes(`${name} (`), !routedNot.includes(name));
		if (name === "tester") t("tester: its team", a?.team, ["ui-tester", "api-tester"]);
		if (name === "fact-checker") t("fact-checker: its team, built-ins all", [a?.team, ["researcher", "video", "pdf-proofer"].every((m) => m in want)], [["researcher", "video", "pdf-proofer"], true]);
	}
	// every built-in expert's entry, from the agent files lets-code writes
	const builtins = [...lc.matchAll(/\n---\n(?:#[^\n]*\n)*name: ([\w-]+)\n[\s\S]*?\n---\n/g)].map((m) => m[0]).filter((fm) => /\nexpert: true\n/.test(fm))
		.map((fm) => ({ name: fm.match(/\nname: ([\w-]+)\n/)[1], platform: (fm.match(/\nplatform: (.*)\n/) || [])[1], expert: { useFor: (fm.match(/\nuse_for: (.*)\n/) || [])[1], keywords: (fm.match(/\nkeywords: (.*)\n/) || [])[1], routed: !/\nroute: false\n/.test(fm) } }));
	const names = builtins.map((b) => b.name).sort();
	t("built-ins found", names, ["acceptance-judge", "api-tester", "design-reviewer", "developer", "expert-builder", "expert-reviewer", "fact-checker", "pdf-proofer", "researcher", "reverse-engineer", "software-factory", "termux-device", "tester", "ui-tester", "video"]);
	const linux = builtins.filter((b) => b.platform !== "termux"), termux = builtins.filter((b) => !b.platform || b.platform === "termux");
	for (const [where, set] of [["Linux", linux], ["Termux", termux]]) {
		const line = mod.snippet(set);
		t(`every built-in on ${where}: the full line, under the budget`, [line.length <= mod.LINE_BUDGET, set.every((b) => line.includes(`${b.name} (${b.expert.useFor})`) === b.expert.routed)], [true, true]);
	}
}

// an expert with runner: factory runs in this session through factory.ts's
// runExpert (a child cannot start the stages' children), never as a child
{
	const sub = await import(pathToFileURL(join(ext, "subagents.ts")).href);
	const lc = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "lets-code"), "utf8");
	const from = lc.indexOf("\npi_write_software_factory() {"); const start = lc.indexOf("<<'LC_EOF'\n---\n", from) + 11;
	const body = lc.slice(start, lc.indexOf("\nLC_EOF\n", start) + 1);
	const a = sub.parseAgentFile(body, join(agentDir, "agents", "software-factory.md"), "user", undefined, false, true);
	t("software-factory: an expert with the factory runner", [a?.name, !!a?.expert, a?.expert?.runner, a?.expert?.ready, a?.expert?.routed], ["software-factory", true, "factory", true, true]);
	t("software-factory: brief", a?.expert?.brief.map((f) => `${f.name}${f.required ? "*" : ""}`), ["ticket", "stages", "criteria", "repo", "how_to_run", "start", "constraints", "resume", "decision", "text"]);
	t("an unknown runner: the file is ignored", sub.parseAgentFile("---\nname: x\ndescription: y\nexpert: true\nrunner: rocket\n---\nz\n", join(agentDir, "agents", "x.md"), "user", undefined, false, true), null);
	writeFileSync(join(ext, "factory.ts"), "export const got = [];\nexport async function runExpert(brief, ctx, signal, progress, callId) { got.push({ brief, callId, cwd: ctx.cwd }); if (progress) progress('factory: plan'); return { text: 'factory run X: done', isError: false }; }\n");
	A("sf.md", "---\nname: sf\ndescription: a pipeline\nrunner: factory\nexpert: true\nuse_for: pipelines of experts\nbrief:\n  - ticket (required): the ticket\n---\nDocumentation only.\n");
	const { tool } = await load();
	clearCalls();
	const c = ctx([true]); const lines = [];
	const r = await tool.execute("call-9", { action: "run", name: "sf", brief: { ticket: "T-1" } }, undefined, (u) => lines.push(u.content[0].text), c);
	const fac = await import(pathToFileURL(join(ext, "factory.ts")).href);
	t("runner: runs in this session, not as a child", [out(r), fac.got.length, fac.got[0]?.brief.ticket, fac.got[0]?.callId, calls().length], ["factory run X: done", 1, "T-1", "call-9", 0]);
	t("runner: the enable dialog first, its progress shown", [c.asked.length, lines.includes("factory: plan")], [1, true]);
	has("runner: alone, never in runs:[..]", out(await run(tool, { action: "run", runs: [{ name: "sf", brief: { ticket: "T" } }, { name: "helper", brief: { target: "x", question: "y" } }] }, ctx([true]))), "sf runs alone");
	has("runner: a brief without its ticket runs nothing", out(await run(tool, { action: "run", name: "sf", brief: {} }, ctx([true]))), "lacks ticket");
	t("runner: nothing more ran", [fac.got.length, calls().length], [1, 0]);
	// a factory call without the name (small models drop it on a resume): a resume or a ticket is the factory's
	has("no name, no software-factory expert: a resume is not guessed", out(await run(tool, { action: "run", brief: { resume: "X", decision: "approve" } }, ctx([true]))), "Give {name, brief}");
	A("software-factory.md", "---\nname: software-factory\ndescription: the factory\nrunner: factory\nexpert: true\nuse_for: tickets\nbrief:\n  - ticket: the ticket\n  - resume: a run to go on with\n  - decision: the decision\n---\nDocumentation only.\n");
	const { tool: t2 } = await load();
	const n0 = fac.got.length;
	const r2 = await run(t2, { action: "run", brief: { resume: "20261030-x", decision: "approve" } }, ctx([true]));
	t("no name, a resume: the factory's", [out(r2), fac.got.length - n0, fac.got.at(-1)?.brief.resume], ["factory run X: done", 1, "20261030-x"]);
	await run(t2, { action: "run", brief: { ticket: "T-2" } }, ctx([true]));
	t("no name, a ticket: the factory's", [fac.got.length - n0, fac.got.at(-1)?.brief.ticket], [2, "T-2"]);
	has("no name, any other brief: still asked for the name", out(await run(t2, { action: "run", brief: { target: "x", question: "y" } }, ctx([true]))), "Give {name, brief}");
	has("no name, no brief: still asked for the name", out(await run(t2, { action: "run" }, ctx([true]))), "Give {name, brief}");
	t("a named call is not changed by it", [out(await run(t2, { action: "run", name: "sf", brief: { ticket: "T-3" } }, ctx([true]))), fac.got.at(-1)?.brief.ticket], ["factory run X: done", "T-3"]);
	rmSync(join(agentDir, "agents", "software-factory.md"));
	rmSync(join(agentDir, "agents", "sf.md")); rmSync(join(ext, "factory.ts"));
}

// --- a team: a lead starts its specialists itself, one level down, and they start nothing
{
	A("spec.md", "---\nname: spec\ndescription: a specialist\nexpert: true\nroute: false\nuse_for: special checks\nbrief:\n  - goal (required): what to check\n---\nYou check.\n");
	A("lead.md", "---\nname: lead\ndescription: a test lead\ntools: read, bash, expert\nteam: spec\nexpert: true\nuse_for: leading checks\nbrief:\n  - goal (required): what to check\n---\nYou lead.\n");
	const sub = await import(pathToFileURL(join(ext, "subagents.ts")).href);
	const lead = sub.parseAgentFile(readFileSync(join(agentDir, "agents", "lead.md"), "utf8"), join(agentDir, "agents", "lead.md"), "user", undefined, false, true);
	t("team: parsed from the agent file", lead?.team, ["spec"]);
	const { tool } = await load();
	t("team: a specialist that is not routed stays out of the main session's line", tool.promptSnippet.includes("spec"), false);
	clearCalls();
	await run(tool, { action: "run", name: "lead", brief: { goal: "check it" } }, ctx([true]));
	const lc = calls().find((x) => x.task.includes("check it"));
	t("team: the lead runs one level down, with one more level and its team named", [lc?.depth, lc?.max, lc?.team], ["1", "2", "spec"]);
	clearCalls();
	await run(tool, { action: "run", name: "helper", brief: { target: "/x", question: "y" } }, ctx([true]));
	t("team: an expert without a team gets neither", [calls()[0]?.max, calls()[0]?.team], [undefined, undefined]);
	const child = await load({ LETS_CODE_SUBAGENT_DEPTH: "1", LETS_CODE_SUBAGENT_MAX_DEPTH: "2", LETS_CODE_EXPERT_TEAM: "spec" });
	t("team: the lead's expert tool lists its team only, the specialist included", [!!child.tool, child.tool?.promptSnippet.includes("spec"), child.tool?.promptSnippet.includes("helper")], [true, true, false]);
	const other = await load({ LETS_CODE_SUBAGENT_DEPTH: "1", LETS_CODE_SUBAGENT_MAX_DEPTH: "2", LETS_CODE_EXPERT_TEAM: "spec" });
	has("team: a name outside the team is unknown there", out(await run(other.tool, { action: "run", name: "helper", brief: { target: "/x", question: "y" } }, ctx([true]))), 'Unknown expert "helper"');
	// a lead's specialist needs no dialog of its own: the child has none, and the user enabled the lead
	clearCalls();
	const teamRun = await run(child.tool, { action: "run", name: "spec", brief: { goal: "check it" } }, ctx());
	t("team: a specialist with no setup runs in its lead's session without being enabled", [out(teamRun).includes("not enabled"), calls().some((x) => x.task.includes("check it"))], [false, true]);
	t("team: and it is not remembered as enabled", state().experts?.spec, undefined);
	t("team: outside a lead's session the same specialist is still dormant", out(await run(tool, { action: "list", name: "spec" }, ctx())).includes("State: dormant"), true);
	t("team: its specialists start nothing (depth 2 of 2)", (await load({ LETS_CODE_SUBAGENT_DEPTH: "2", LETS_CODE_SUBAGENT_MAX_DEPTH: "2", LETS_CODE_EXPERT_TEAM: "spec" })).tool, null);
	t("team: a project's agent cannot raise its depth", sub.parseAgentFile(readFileSync(join(agentDir, "agents", "lead.md"), "utf8"), join(agentDir, "agents", "lead.md"), "project", undefined, false, true)?.source, "project");
	rmSync(join(agentDir, "agents", "spec.md")); rmSync(join(agentDir, "agents", "lead.md"));
}

// --- the hand-back check: a code file written and not run after gets one more turn
{
	const prompts = () => existsSync(join(work, "prompts")) ? readFileSync(join(work, "prompts"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
	const go = async (question) => { rmSync(join(work, "prompts"), { force: true }); const m = await load(); return out(await run(m.tool, { action: "run", name: "helper", brief: { target: "/x", question } }, ctx([]))); };
	let r = await go("WRITE src/app.py");
	let p = prompts();
	has("handback: the task carries the rule", p[0], "Before you hand back: if what you produced compiles or runs");
	t("handback: written, not run -> a second turn naming the file", [p.length, /^Before your answer goes back: you changed src\/app\.py and ran nothing after that/.test(p[1] ?? "")], [2, true]);
	has("handback: its answer replaces the first", r, "Result for: Before your answer goes back");
	has("handback: both turns counted", r, "2 turns");
	await go("WRITE src/app.py RUN"); t("handback: run after the write -> no second turn", prompts().length, 1);
	await go("RUN; WRITE a.ts WRITE b.ts RUN; WRITE c.go"); t("handback: only writes after the last command", prompts()[1]?.match(/you changed (.*?) and ran/)?.[1], "c.go");
	await go("WRITE README.md WRITE notes.txt"); t("handback: docs only -> no second turn", prompts().length, 1);
	await go("FAIL_WRITE x.js"); t("handback: a failed edit changed nothing -> no second turn", prompts().length, 1);
	await go("nothing to write"); t("handback: no writes -> no second turn", prompts().length, 1);
	process.env.LETS_CODE_HANDBACK_CHECK = "0"; await go("WRITE src/app.py"); delete process.env.LETS_CODE_HANDBACK_CHECK; p = prompts();
	t("handback: LETS_CODE_HANDBACK_CHECK=0 -> no rule, no second turn", [p.length, p[0].includes("Before you hand back")], [1, false]);
	const sub = await import(pathToFileURL(join(ext, "subagents.ts")).href);
	const ev = (name, args, isError) => ({ t: "tool", name, args, isError });
	t("unrunWrites: file_path too, each once", sub.unrunWrites([ev("edit", { file_path: "a.rs" }), ev("write", { path: "a.rs" }), ev("read", { path: "b.rs" })]), ["a.rs"]);
}

// --- parallel runs: each names its peers and how to meet them (sessions on)
{
	const m = await load();
	const two = { action: "run", runs: [{ name: "helper", brief: { target: "/api", question: "define the parse API" } }, { name: "helper", brief: { target: "/ui", question: "wire the UI to parse" } }] };
	process.env.LETS_CODE_SESSIONS_ON = "1"; clearCalls();
	await run(m.tool, two, ctx([]));
	const api = calls().find((c) => c.task.includes("## Question\ndefine the parse API"))?.task ?? "", ui = calls().find((c) => c.task.includes("## Question\nwire the UI"))?.task ?? "";
	has("parallel: a section on working alongside", api, "## Working alongside\nYou run in parallel with another agent of the same call:\n- helper: /ui wire the UI to parse");
	has("parallel: the other names its peer too", ui, "- helper: /api define the parse API");
	has("parallel: message siblings, wait before integrating", api, 'use the message tool with to "siblings"');
	clearCalls(); await run(m.tool, { action: "run", name: "helper", brief: { target: "/x", question: "alone" } }, ctx([]));
	t("parallel: a single run gets no section", calls()[0]?.task.includes("Working alongside"), false);
	delete process.env.LETS_CODE_SESSIONS_ON; clearCalls();
	await run(m.tool, two, ctx([]));
	t("parallel: sessions off -> no section (no channel to meet on)", calls().some((c) => c.task.includes("Working alongside")), false);
	const sub = await import(pathToFileURL(join(ext, "subagents.ts")).href);
	process.env.LETS_CODE_SESSIONS_ON = "1";
	has("withPeers: past the concurrency, some start later", sub.withPeers("a", [1, 2, 3].map((i) => ({ agent: `x${i}`, task: `t${i}` })), 0), "2 other agents of the same call (2 run at once: some start later)");
	delete process.env.LETS_CODE_SESSIONS_ON;
}

// --- status and extend from the expert tool (a lead with a team has no subagent tool)
{
	const m = await load();
	has("expert status: nothing running", out(await run(m.tool, { action: "status" }, ctx([]))), "No subagent or expert is running.");
	has("expert extend: nothing by that name", out(await run(m.tool, { action: "extend", name: "helper", timeout: 600 }, ctx([]))), 'No running run "helper"');
}

// the children stop on their own (input closed, then signals after a grace):
// wait for them, so the folder can go at exit (Windows keeps a live
// process's working directory)
{
	const pids = existsSync(join(work, "pids")) ? readFileSync(join(work, "pids"), "utf8").split("\n").filter(Boolean).map(Number) : [];
	const alive = (p) => { try { process.kill(p, 0); return true; } catch { return false; } };
	for (let i = 0; i < 400 && pids.some(alive); i++) await new Promise((r) => setTimeout(r, 20));
}
console.log(`\n${n} checks, ${fail ? "FAILURES" : "all passed"}`);
process.exit(fail);
