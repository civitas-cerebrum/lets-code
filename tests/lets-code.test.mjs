#!/usr/bin/env node
// Unit test for the index of the one pi extension lets-code writes
// (~/.pi/agent/extensions/lets-code/index.ts), which loads each feature
// module next to it. With fake modules in a scratch copy: each present
// module (<feature>.ts or <feature>/index.ts, sync or async) loads once, in
// order; one that throws on import or in setup is reported by name, with a
// UI and without, and the others still load; missing ones are skipped.
// Needs Node >= 22.6.
//
//   tests/lets-code.test.mjs [path/to/lets-code/index.ts]
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const extPath = process.argv[2] ?? join(homedir(), ".pi/agent/extensions/lets-code/index.ts");
const src = readFileSync(extPath, "utf8").replace(/^import type .*$/m, "");
let fail = 0;
const t = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) { fail = 1; console.log(`FAIL ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); } else console.log(`ok    ${name}`); };

const work = mkdtempSync(join(tmpdir(), "lets-code-index-test-"));
let n = 0;
// a scratch extension dir: the index plus the given modules ({ path: source })
async function load(modules, ui) {
	const dir = join(work, `ext-${n++}`);
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, "index.ts"), src);
	for (const [p, body] of Object.entries(modules)) {
		mkdirSync(join(dir, p, ".."), { recursive: true });
		writeFileSync(join(dir, p), body);
	}
	globalThis.__loaded = [];
	const handlers = {};
	const pi = { on(ev, h) { (handlers[ev] ??= []).push(h); } };
	const mod = await import(pathToFileURL(join(dir, "index.ts")).href);
	await mod.default(pi);
	const notes = [], errs = [];
	const origErr = console.error;
	console.error = (m) => errs.push(String(m));
	try {
		for (const h of handlers.session_start ?? []) await h({}, ui ? { hasUI: true, ui: { notify: (m, k) => notes.push([m, k]) } } : { hasUI: false });
	} finally { console.error = origErr; }
	return { mod, loaded: globalThis.__loaded, handlers, notes, errs };
}
const ok = (name) => `export default function (pi) { globalThis.__loaded.push(${JSON.stringify(name)}); pi.on("x-${name}", () => {}); }\n`;

{
	const r = await load({ "footer.ts": ok("footer"), "agent-guard.ts": ok("agent-guard"), "subagents.ts": ok("subagents"),
		"sandbox/index.ts": `export default async function (pi) { await new Promise((r) => setTimeout(r, 5)); globalThis.__loaded.push("sandbox"); }\n`,
		"grounding.ts": `export default function (pi) { globalThis.__loaded.push("grounding"); throw new Error("setup broke"); }\n`,
		"mandate.ts": `import "./no-such-module.ts";\nexport default function () { globalThis.__loaded.push("mandate"); }\n`,
		"unknown.ts": ok("unknown") }, true);
	t("present modules load once each, in order (async waited for)", r.loaded, ["agent-guard", "footer", "grounding", "sandbox", "subagents"]);
	t("each module got the real pi", Object.keys(r.handlers).filter((k) => k.startsWith("x-")).sort(), ["x-agent-guard", "x-footer", "x-subagents"]);
	t("one notification with a UI", r.notes.length, 1);
	t("  as an error", r.notes[0]?.[1], "error");
	t("  naming the setup that threw", /grounding \(setup broke\)/.test(r.notes[0]?.[0] ?? ""), true);
	t("  naming the module that failed to import", /mandate \(/.test(r.notes[0]?.[0] ?? ""), true);
	t("  and not the ones that loaded", /footer|sandbox|agent-guard/.test(r.notes[0]?.[0] ?? ""), false);
	t("nothing on stderr with a UI", r.errs, []);
	t("a file that is not a feature is not loaded", r.loaded.includes("unknown"), false);
	t("the feature list", r.mod.FEATURES, ["agent-guard", "backend", "claude", "claude-code", "core-memory", "disposable-thinking", "footer", "git-guard", "grounding", "mandate", "memory-guard", "sandbox", "session-tag", "sessions", "experts", "factory", "subagents", "thinking", "compaction-fit", "image-limit", "about"]);
}
{
	const r = await load({ "backend.ts": `export default function () { throw "plain"; }\n`, "session-tag.ts": ok("session-tag") }, false);
	t("without a UI: the failure goes to stderr", r.errs.length === 1 && /backend \(plain\)/.test(r.errs[0]), true);
	t("without a UI: the others still load", r.loaded, ["session-tag"]);
}
{
	const r = await load({ "git-guard.ts": `export const x = 1;\n`, "memory-guard.ts": ok("memory-guard") }, true);
	t("a module without a default function is reported", /git-guard \(no default export function\)/.test(r.notes[0]?.[0] ?? ""), true);
	t("  and the rest load", r.loaded, ["memory-guard"]);
}
{
	const r = await load({}, true);
	t("no modules: nothing loads, nothing reported (the one session_start: the model put back on a switch)", [r.loaded, r.notes, r.handlers.session_start?.length], [[], [], 1]);
}
{
	const r = await load({ "footer.ts": ok("footer"), "footer/index.ts": ok("footer-dir") }, true);
	t("<feature>.ts wins over <feature>/index.ts", r.loaded, ["footer"]);
}

// --- lineage: who an outside child is (a headless pi below another lets-code pi, not one of its subagents)
{
	const r = await load({});
	const { lineage } = r.mod ?? await import(pathToFileURL(join(work, `ext-${n - 1}`, "index.ts")).href);
	const up = () => true, down = () => false;
	t("lineage: a json pi under a live owner is its outside child, named by --name", lineage({ LETS_CODE_OWNER_PID: "100" }, ["node", "pi", "--mode", "json", "-p", "--name", "achilles-inspector"], 200, up), { outsideOf: 100, name: "achilles-inspector" });
	t("lineage: --name=x, and no name is pi", [lineage({ LETS_CODE_OWNER_PID: "100" }, ["pi", "-p", "--name=qa"], 200, up), lineage({ LETS_CODE_OWNER_PID: "100" }, ["pi", "--print"], 200, up)], [{ outsideOf: 100, name: "qa" }, { outsideOf: 100, name: "pi" }]);
	t("lineage: one of lets-code's own subagents is not", lineage({ LETS_CODE_OWNER_PID: "100", LETS_CODE_SUBAGENT_DEPTH: "1" }, ["pi", "--mode", "rpc"], 200, up), {});
	t("lineage: an interactive pi is not", lineage({ LETS_CODE_OWNER_PID: "100" }, ["pi"], 200, up), {});
	t("lineage: no owner, itself, or a dead one: not", [lineage({}, ["pi", "-p"], 200, up), lineage({ LETS_CODE_OWNER_PID: "200" }, ["pi", "-p"], 200, up), lineage({ LETS_CODE_OWNER_PID: "100" }, ["pi", "-p"], 200, down)], [{}, {}, {}]);
	t("lineage: a name is cleaned", lineage({ LETS_CODE_OWNER_PID: "100" }, ["pi", "-p", "--name", "a b;c\n"], 200, up).name, "a-b-c-");
	t("lineage: this process names itself the owner of what it starts", process.env.LETS_CODE_OWNER_PID, String(process.pid));
}

// --- /extensions: a menu of lets-code's optional extensions, toggled through the launcher
{
	const r = await load({});
	const m = r.mod;
	// (the fake is a sh script, run with Git Bash on Windows: its paths with /)
	const fake = join(work, "fake-launcher"), sh = (p) => p.replace(/\\/g, "/"), calls = sh(join(work, "launcher-calls")), state = sh(join(work, "hook-on"));
	writeFileSync(fake, `#!/bin/sh\necho "$*" >> ${calls}\ncase "$2" in status) [ -e ${state} ] && { echo installed; exit 0; }; echo "not installed"; exit 3 ;; install) touch ${state}; echo "installed in settings"; exit 0 ;; uninstall) rm -f ${state}; echo "removed"; exit 0 ;; esac\n`, { mode: 0o755 });
	process.env.LETS_CODE_LAUNCHER = fake; process.env.LETS_CODE_SESSIONS_ON = "1";
	const commands = {};
	await m.default({ on() {}, registerCommand: (name, c) => { commands[name] = c; } });
	t("extensions: /extensions is registered", typeof commands.extensions?.handler, "function");
	t("extensions: claude-hook is one", m.EXTENSIONS.map((x) => x.id), ["claude-hook"]);
	const logs = []; const origLog = console.log; console.log = (x) => logs.push(String(x));
	await commands.extensions.handler("", { hasUI: false });
	console.log = origLog;
	t("extensions: without a UI, the list with its state", logs.at(-1), "○ Claude Code messages (claude-hook): off");
	const notes = [];
	const ui = (answers) => ({ hasUI: true, ui: { notify: (msg, ty) => notes.push([ty, msg]), select: async (_title, opts) => { const a = answers.shift(); return typeof a === "number" ? opts[a] : a; } } });
	await commands.extensions.handler("", ui([0, 0]));
	t("extensions: menu, pick, confirm: turned on through the launcher", [readFileSync(calls, "utf8").includes("claude-hook install"), notes.at(-1)], [true, ["info", "installed in settings"]]);
	await commands.extensions.handler("", ui([0, 1]));
	t("extensions: leave it: nothing changes", [readFileSync(calls, "utf8").includes("uninstall"), (await m.extensionState(m.EXTENSIONS[0]))], [false, "on"]);
	await commands.extensions.handler("claude-hook off", ui([]));
	t("extensions: /extensions claude-hook off", [readFileSync(calls, "utf8").includes("claude-hook uninstall"), await m.extensionState(m.EXTENSIONS[0])], [true, "off"]);
	await commands.extensions.handler("nope on", ui([]));
	t("extensions: an unknown name says so", notes.at(-1)[0], "warning");
	process.env.LETS_CODE_SESSIONS_ON = "";
	await commands.extensions.handler("claude-hook on", ui([]));
	t("extensions: claude-hook needs sessions on", [notes.at(-1)[1], await m.extensionState(m.EXTENSIONS[0])], ["Claude Code messages needs sessions (SESSIONS=true).", "off"]);
	process.env.LETS_CODE_LAUNCHER = join(work, "missing");
	t("extensions: no launcher: unknown, not a crash", await m.extensionState(m.EXTENSIONS[0]), "unknown");
	delete process.env.LETS_CODE_LAUNCHER; delete process.env.LETS_CODE_SESSIONS_ON;
	const subCommands = {};
	process.env.LETS_CODE_SUBAGENT_DEPTH = "1";
	await m.default({ on() {}, registerCommand: (name, c) => { subCommands[name] = c; } });
	t("extensions: not in a subagent", "extensions" in subCommands, false);
	delete process.env.LETS_CODE_SUBAGENT_DEPTH;
}

// #132: a session switched to gets its own model and thinking level back.
// pi opens it with the launch's --model; the session's entries say what it had
{
	const r = await load({ "subagents.ts": `export default function (pi) { pi.on("session_start", () => { globalThis.__loaded.push("subagents start"); }); }\n` }, true);
	const m = r.mod;
	const branch = [{ type: "model_change", provider: "lets-code", modelId: "launch" }, { type: "thinking_level_change", thinkingLevel: "medium" },
		{ type: "message" }, { type: "model_change", provider: "lets-code", modelId: "picked" }, { type: "thinking_level_change", thinkingLevel: "high" }, { type: "message" }];
	t("#132 ownSelection: the last model and level picked", (({ provider, modelId, level }) => ({ provider, modelId, level }))(m.ownSelection(branch)), { provider: "lets-code", modelId: "picked", level: "high" });
	t("#132 ownSelection: none", m.ownSelection([{ type: "message" }]), {});
	const models = { "lets-code/launch": { provider: "lets-code", id: "launch" }, "lets-code/picked": { provider: "lets-code", id: "picked" } };
	const fake = (file, b = branch) => {
		const st = { model: models["lets-code/launch"], level: "low", calls: [] };
		const pi = { setModel: async (x) => { st.calls.push(`model ${x.id}`); st.model = x; st.level = "off"; return true; }, getThinkingLevel: () => st.level, setThinkingLevel: (l) => { st.calls.push(`thinking ${l}`); st.level = l; } };
		const ctx = { get model() { return st.model; }, modelRegistry: { find: (p, id) => models[`${p}/${id}`] }, sessionManager: { getSessionFile: () => file, getBranch: () => b } };
		return { st, pi, ctx };
	};
	const main = join(work, "sessions", "main.jsonl");
	for (const reason of ["resume", "fork"]) {
		const f = fake(main); await m.restoreSelection(f.pi, { reason }, f.ctx);
		t(`#132 ${reason}: the session's model, then its level (after the model's)`, [f.st.calls, f.st.model.id, f.st.level], [["model picked", "thinking high"], "picked", "high"]);
	}
	for (const reason of ["new", "reload", undefined]) {
		const f = fake(main); await m.restoreSelection(f.pi, { reason }, f.ctx);
		t(`#132 ${reason ?? "no reason"}: left to pi (the launch's, or the session as it is)`, f.st.calls, []);
	}
	const same = fake(main, branch.slice(0, 2)); await m.restoreSelection(same.pi, { reason: "resume" }, same.ctx);
	t("#132 resume, the launch's model already: only the level", same.st.calls, ["thinking medium"]);
	const gone = fake(main, [{ type: "model_change", provider: "lets-code", modelId: "removed" }]); await m.restoreSelection(gone.pi, { reason: "resume" }, gone.ctx);
	t("#132 resume, a model no longer there: the launch's stays", gone.st.calls, []);
	for (const f of [join(work, "agent", "lets-code-runs", "s1", "r1.view.jsonl"), join(work, "agent", "lets-code-runs", "s1", "r1.pi.jsonl")]) {
		const v = fake(f); await m.restoreSelection(v.pi, { reason: "resume" }, v.ctx);
		t(`#132 a subagent's session (${f.split(/[\\/]/).pop()}): the view's to set, not touched here`, v.st.calls, []);
	}
	// startup: a session resumed at launch (-c, -r, --session). The launcher
	// starts pi without --model there (LETS_CODE_LAUNCH_MODEL names the launch's):
	// pi opens the session with its own model and level
	{
		const notes = [];
		const ui = (f) => { f.ctx.hasUI = true; f.ctx.ui = { notify: (msg, kind) => notes.push([msg, kind]) }; return f; };
		const opened = (b, model, level) => { const f = ui(fake(main, b)); f.st.model = model; f.st.level = level; return f; };
		process.env.LETS_CODE_LAUNCH_MODEL = "lets-code/launch";
		const nat = opened(branch, models["lets-code/picked"], "high"); await m.restoreSelection(nat.pi, { reason: "startup" }, nat.ctx);
		t("resume at launch: pi opened it with its own model and level: nothing set, nothing written twice", [nat.st.calls, nat.st.model.id, nat.st.level], [[], "picked", "high"]);
		t("resume at launch: the session's own model is said (the banner named the launch's)", [/this session's own model: lets-code\/picked \(not the launch's launch\)/.test(notes.at(-1)?.[0] ?? ""), notes.at(-1)?.[1]], [true, "info"]);
		models["lets-code/picked"].contextWindow = 1000000;
		const win = opened(branch, models["lets-code/picked"], "high"); await m.restoreSelection(win.pi, { reason: "startup" }, win.ctx);
		t("resume at launch: with its context window", /lets-code\/picked, 1\.0M context/.test(notes.at(-1)?.[0] ?? ""), true);
		delete models["lets-code/picked"].contextWindow;
		const n0 = notes.length;
		const same = opened(branch.slice(0, 3), models["lets-code/launch"], "medium"); await m.restoreSelection(same.pi, { reason: "startup" }, same.ctx);
		t("resume at launch: the session's model is the launch's: nothing set, nothing said", [same.st.calls, notes.length], [[], n0]);
		const pick = { provider: "Anthropic", id: "pis-pick" };
		const gone = opened([{ type: "message" }, { type: "model_change", provider: "lets-code", modelId: "removed" }, { type: "thinking_level_change", thinkingLevel: "high" }], pick, "medium");
		await m.restoreSelection(gone.pi, { reason: "startup" }, gone.ctx);
		t("resume at launch: a model no longer there (pi fell back): the launch's, the level, a warning", [gone.st.calls, gone.st.model.id, notes.some(([x, k]) => k === "warning" && /lets-code\/removed is not available now \(not served, or no key for it\); going on with lets-code\/launch/.test(x))], [["model launch", "thinking high"], "launch", true]);
		const nu = opened([{ type: "model_change", provider: "Anthropic", modelId: "pis-pick" }], pick, "medium"); await m.restoreSelection(nu.pi, { reason: "startup" }, nu.ctx);
		t("resume at launch: --session naming a new file: the launch's model, as always", [nu.st.calls, nu.st.model.id], [["model launch"], "launch"]);
		const nu2 = opened([], models["lets-code/launch"], "medium"); await m.restoreSelection(nu2.pi, { reason: "startup" }, nu2.ctx);
		t("resume at launch: a new session on the launch's model: untouched", nu2.st.calls, []);
		process.env.LETS_CODE_PIN_THINKING = "low";
		const pt = opened(branch, models["lets-code/picked"], "high"); await m.restoreSelection(pt.pi, { reason: "startup" }, pt.ctx);
		t("resume at launch: --thinking-level on the command line wins", [pt.st.calls, pt.st.model.id, pt.st.level], [["thinking low"], "picked", "low"]);
		delete process.env.LETS_CODE_PIN_THINKING; delete process.env.LETS_CODE_LAUNCH_MODEL;
		// --model on the command line: pi gets it (no LETS_CODE_LAUNCH_MODEL)
		process.env.LETS_CODE_PIN_MODEL = "1";
		const pm = fake(main); await m.restoreSelection(pm.pi, { reason: "startup" }, pm.ctx);
		t("resume at launch: --model on the command line wins (written as the session's model); the session's level", [pm.st.calls, pm.st.model.id], [["model launch", "thinking high"], "launch"]);
		const ps = fake(main, [...branch.slice(0, 3)]); await m.restoreSelection(ps.pi, { reason: "startup" }, ps.ctx);
		t("resume at launch: --model, the session's already: nothing written", ps.st.calls, ["thinking medium"]);
		const pr = fake(main); await m.restoreSelection(pr.pi, { reason: "resume" }, pr.ctx);
		t("resume at launch: the pin is the launch's: /resume later takes the session's", pr.st.model.id, "picked");
		delete process.env.LETS_CODE_PIN_MODEL;
		// pi started with the launch's --model on a resumed session another way (--fork): set as on /resume
		const f = fake(main); await m.restoreSelection(f.pi, { reason: "startup" }, f.ctx);
		t("resume at launch, the launch's --model given to pi: the session's model, then its level", [f.st.calls, f.st.model.id, f.st.level], [["model picked", "thinking high"], "picked", "high"]);
		const nokey = ui(fake(main)); nokey.pi.setModel = async () => false;
		await m.restoreSelection(nokey.pi, { reason: "startup" }, nokey.ctx);
		t("resume at launch, the launch's --model given to pi: a model with no key now: the launch's, a note", [nokey.st.model.id, /not usable now \(no key for it\)/.test(notes.at(-1)?.[0] ?? "")], ["launch", true]);
		process.env.LETS_CODE_SUBAGENT_DEPTH = "1"; process.env.LETS_CODE_LAUNCH_MODEL = "lets-code/launch";
		const sub = fake(main); await m.restoreSelection(sub.pi, { reason: "startup" }, sub.ctx);
		t("resume at launch: a subagent's launch: left to its own flags", sub.st.calls, []);
		delete process.env.LETS_CODE_SUBAGENT_DEPTH;
		for (const file of [join(work, "agent", "lets-code-runs", "s1", "r1.view.jsonl"), join(work, "agent", "lets-code-runs", "s1", "r1.pi.jsonl")]) {
			const v = fake(file); await m.restoreSelection(v.pi, { reason: "startup" }, v.ctx);
			t(`resume at launch: a subagent's session (${file.split(/[\\/]/).pop()}): not touched`, v.st.calls, []);
		}
		delete process.env.LETS_CODE_LAUNCH_MODEL;
	}
	// after the modules' own session_start: the subagent view knows the main session is open
	const order = [];
	globalThis.__loaded = [];
	const f = fake(main); f.pi.on = (ev, h) => { (f.pi.h ??= {})[ev] = [...(f.pi.h[ev] ?? []), h]; };
	const dir = join(work, "order"); mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, "index.ts"), src);
	writeFileSync(join(dir, "subagents.ts"), `export default function (pi) { pi.on("session_start", () => { globalThis.__loaded.push("subagents start"); }); }\n`);
	const om = await import(pathToFileURL(join(dir, "index.ts")).href); await om.default(f.pi);
	const setModel = f.pi.setModel; f.pi.setModel = async (x) => { order.push([...globalThis.__loaded]); return setModel(x); };
	for (const h of f.pi.h.session_start) await h({ reason: "resume" }, f.ctx);
	t("#132 restored after the modules' session_start", order, [["subagents start"]]);
}

rmSync(work, { recursive: true, force: true });
process.exit(fail);
