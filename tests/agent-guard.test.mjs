#!/usr/bin/env node
// Unit test for the agent guard extension that lets-code writes
// (~/.pi/agent/extensions/lets-code/agent-guard.ts). Loads it with a fake pi and
// drives its handlers. Needs Node >= 22.6 (runs the .ts directly: it only
// imports types from pi).
//
//   tests/agent-guard.test.mjs [path/to/lets-code/agent-guard.ts]
import { mkdtempSync, writeFileSync, readFileSync, rmSync, realpathSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// controllable clock for the time-based rules
const realNow = Date.now; let fakeNow = null;
Date.now = () => (fakeNow ?? realNow());
const advance = (ms) => { fakeNow = (fakeNow ?? realNow()) + ms; };

const extPath = process.argv[2] ?? join(homedir(), ".pi/agent/extensions/lets-code/agent-guard.ts");
const work = realpathSync(mkdtempSync(join(tmpdir(), "agentguard-test-")));
const src = readFileSync(extPath, "utf8").replace(/^import type .*$/m, "");

let fail = 0, n = 0;
function check(name, got, want) {
	n++;
	const ok = JSON.stringify(got) === JSON.stringify(want);
	if (!ok) { fail++; console.log(`FAIL ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
}

// Each load gets its own copy so module-level env reads see that load's env.
let loads = 0;
async function load(env) {
	for (const k of ["LETS_CODE_AGENT_GUARD_ON", "LETS_CODE_BASH_TIMEOUT", "LETS_CODE_WRAP_TURNS", "LETS_CODE_WRAP_MINUTES", "LETS_CODE_AGENT_GUARD_LOG", "LETS_CODE_FIRM_STOP", "LETS_CODE_LOOP_NUDGE", "LETS_CODE_LOOP_STOP", "LETS_CODE_AUTOPILOT_TURNS", "LETS_CODE_DISK_SCAN", "LETS_CODE_SUBAGENT_DEPTH"]) delete process.env[k];
	Object.assign(process.env, env);
	const f = join(work, `agentguard-${loads++}.ts`);
	writeFileSync(f, src);
	const mod = await import(pathToFileURL(f).href);
	const handlers = {};
	const pi = {
		level: "medium",
		on(ev, h) { handlers[ev] = h; return () => {}; },
		getThinkingLevel() { return this.level; },
		setThinkingLevel(l) { this.level = l; },
	};
	mod.default(pi);
	return { mod, pi, handlers, emit: (ev, e) => handlers[ev]?.({ type: ev, ...e }, {}) };
}
const bash = (h, command, input = {}) => { const e = { toolName: "bash", toolCallId: "x", input: { command, ...input } }; h.emit("tool_call", e); return e.input; };
const result = (h, toolName, text, isError = false, input = {}) => h.emit("tool_result", { toolName, toolCallId: "x", input, content: [{ type: "text", text }], isError });
const edit = (h, path, ok = true) => { h.emit("tool_call", { toolName: "edit", toolCallId: "e", input: { path, edits: [{ oldText: "a" + Math.random(), newText: "b" }] } }); return result(h, "edit", ok ? "Successfully replaced 1 block(s)" : "Could not find the exact text", !ok, { path }); };
const turn = (h, msg) => h.emit("turn_end", { message: { role: "assistant", stopReason: "toolUse", content: [{ type: "toolCall", name: "bash", arguments: {} }], ...msg }, toolResults: [] });

// --- inert unless switched on
{
	const h = await load({});
	check("inert: no handlers", Object.keys(h.handlers).length, 0);
}

// --- testStatus parses the formats seen in benchmark sessions
{
	const { mod } = await load({});
	const t = mod.testStatus;
	check("unittest ok", t("....\n----\nRan 4 tests in 0.01s\n\nOK"), 0);
	check("unittest failed", t("Ran 21 tests in 0.02s\n\nFAILED (failures=2, errors=11)"), 13);
	check("unittest errors only", t("Ran 3 tests\n\nFAILED (errors=1)"), 1);
	check("n passed n failed", t("40 passed, 3 failed"), 3);
	check("pytest failed", t("=== 2 failed, 10 passed in 0.1s ==="), 2);
	check("pytest ok", t("============ 12 passed in 0.05s ============"), 0);
	check("FAIL lines", t("FAIL: a\nok b\nFAIL: c\n"), 2);
	check("ALL PASS", t("checked 30 cases\nALL PASS"), 0);
	check("not a test", t("Successfully wrote to calc.py"), null);
	check("mixed summaries: the failure wins", t("value tests: 130 pass, 1 fail\nerror tests: 0 failures"), 1);
	check("unittest line counts are not failures", t("Ran 9 tests in 0.1s\n\nFAILED (failures=4)"), 4);
	check("no pass marker and no count: not a test", t("Traceback ...\nValueError: bad"), null);
	check("key=value counters", t("ERROR MISMATCH x\nchecked=20000 failures=51 skipped=0"), 51);
	check("key=value zero", t("checked=20000 failures=0 skipped=0"), 0);
}

// --- bash timeout: added when missing, model's own value kept
{
	const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1", LETS_CODE_BASH_TIMEOUT: "120" });
	check("timeout added", bash(h, "python3 fuzz.py").timeout, 120);
	check("timeout kept", bash(h, "make", { timeout: 900 }).timeout, 900);
	const other = { toolName: "read", toolCallId: "y", input: { path: "a" } };
	h.emit("tool_call", other);
	check("read untouched", other.input.timeout, undefined);
	const ev = { systemPromptOptions: { sections: {} } };
	await h.emit("before_agent_start", ev);
	check("prompt names the default timeout", /without a timeout are stopped after 120s; pass `timeout`/.test(ev.systemPromptOptions.sections.lets_code_verification), true);
	// a call stopped by our default gets a hint; one with the model's own timeout does not
	bash(h, "npm run build");
	const r = await result(h, "bash", "building...\n\nCommand timed out after 120 seconds", true);
	check("timeout by the default: hint appended", /Stopped by the 120s default timeout; rerun with a larger `timeout`/.test(r?.content?.at(-1)?.text ?? ""), true);
	check("timeout hint keeps the original output", r?.content?.[0]?.text, "building...\n\nCommand timed out after 120 seconds");
	bash(h, "npm run build", { timeout: 900 });
	check("model's own timeout: no hint", await result(h, "bash", "Command timed out after 900 seconds", true), undefined);
	bash(h, "ls");
	check("no timeout: no hint", await result(h, "bash", "a b"), undefined);
}
for (const off of ["0", "off"]) {
	const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1", LETS_CODE_BASH_TIMEOUT: off });
	check(`BASH_TIMEOUT=${off}: no timeout set`, bash(h, "python3 fuzz.py").timeout, undefined);
	const ev = { systemPromptOptions: { sections: {} } };
	await h.emit("before_agent_start", ev);
	check(`BASH_TIMEOUT=${off}: prompt does not mention a timeout`, /timeout/.test(ev.systemPromptOptions.sections.lets_code_verification), false);
}
{
	const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
	check("default bash timeout is 300", bash(h, "python3 fuzz.py").timeout, 300);
}

// --- cut-off reply without a tool call: continuation, capped at 3
{
	const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
	const cut = { stopReason: "length", content: [{ type: "text", text: "long reasoning..." }] };
	const r = await turn(h, cut);
	check("length nudge continues", r?.continue, true);
	check("length nudge message", r?.entries?.[0]?.type, "custom_message");
	await turn(h, cut); await turn(h, cut);
	check("length nudge capped at 3 in a row", await turn(h, cut), undefined);
	check("length with tool call: no nudge", await turn(h, { stopReason: "length" }), undefined);
	// the cap counts cut replies in a row: a normal reply (or a call) between resets it
	const g = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
	await turn(g, cut); await turn(g, cut); await turn(g, cut);
	await turn(g, { stopReason: "stop", content: [{ type: "text", text: "done with that part" }] });
	check("length nudge: again after a normal reply", (await turn(g, cut))?.continue, true);
	await turn(g, cut); await turn(g, cut);
	check("length nudge: capped again after 3 more in a row", await turn(g, cut), undefined);
}

// --- wrap-up: once, after tests pass for WRAP_TURNS turns; a failure resets the count
{
	const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1", LETS_CODE_WRAP_TURNS: "3" });
	bash(h, "python3 test_t.py"); await result(h, "bash", "Ran 5 tests\n\nFAILED (failures=1)");
	for (let i = 0; i < 5; i++) check(`no wrap while failing ${i}`, await turn(h), undefined);
	bash(h, "python3 test_t.py"); await result(h, "bash", "Ran 5 tests\n\nOK");
	check("no wrap at pass+1", await turn(h), undefined);
	check("no wrap at pass+2", await turn(h), undefined);
	bash(h, "python3 test_t.py"); await result(h, "bash", "Ran 6 tests\n\nFAILED (failures=1)");
	check("failure resets", await turn(h), undefined);
	bash(h, "python3 test_t.py"); await result(h, "bash", "Ran 6 tests\n\nOK");
	await turn(h); await turn(h);
	check("3 passing turns within 2 min: no wrap yet", await turn(h), undefined);
	advance(2 * 60_000);
	const r = await turn(h);
	check("wrap after 3 passing turns and 2 min", r?.entries?.[0]?.content?.includes("finish with a short summary"), true);
	check("wrap is advisory: no 'make no further tool calls'", /no further tool calls|finish now/.test(r?.entries?.[0]?.content ?? ""), false);
	check("wrap does not force a request", r?.continue, undefined);
	await turn(h);
	check("wrap only once", await turn(h), undefined);
}
{
	const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1", LETS_CODE_WRAP_TURNS: "0", LETS_CODE_FIRM_STOP: "1" });
	bash(h, "python3 test_t.py"); await result(h, "bash", "Ran 5 tests\n\nOK");
	advance(10 * 60_000);
	let any = false;
	for (let i = 0; i < 12; i++) { const r = await turn(h); if (r?.entries?.length) any = true; if (i === 5) advance(10 * 60_000); }
	check("WRAP_TURNS=0: no wrap note and no firm stop", any, false);
}


// --- v10: firm stop after an ignored wrap-up (opt-in: LETS_CODE_FIRM_STOP=1)
{
	const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1", LETS_CODE_WRAP_TURNS: "2" });
	await edit(h, "calc.py");
	bash(h, "python3 test_t.py"); await result(h, "bash", "Ran 5 tests\n\nOK");
	advance(3 * 60_000);
	let wrapped = false, stopped = false;
	for (let i = 0; i < 14; i++) { const r = await turn(h); if (r?.entries?.some((e) => /finish with a short summary/.test(e.content))) wrapped = true; if (r?.entries?.some((e) => /Stop now|no further tool calls/.test(e.content))) stopped = true; }
	advance(10 * 60_000);
	if ((await turn(h))?.entries?.some((e) => /Stop now|no further tool calls/.test(e.content))) stopped = true;
	check("default: wrap-up note fires", wrapped, true);
	check("default: no firm stop, however long", stopped, false);
}
{
	const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1", LETS_CODE_WRAP_TURNS: "2", LETS_CODE_FIRM_STOP: "1" });
	await edit(h, "calc.py");
	bash(h, "python3 test_t.py"); await result(h, "bash", "Ran 5 tests\n\nOK");
	advance(3 * 60_000);
	let w = null;
	for (let i = 0; i < 5 && !w; i++) { const r = await turn(h); if (r?.entries?.some((e) => /finish with a short summary/.test(e.content))) w = r; }
	check("wrap-up fires", !!w, true);
	for (let i = 0; i < 5; i++) check(`no stop yet ${i}`, (await turn(h))?.entries?.some((e) => /Stop now/.test(e.content)) ?? false, false);
	const st = await turn(h);
	check("6 turns after the wrap-up without a source change: firm stop", st?.entries?.some((e) => /Stop now/.test(e.content)), true);
	check("firm stop only once", (await turn(h))?.entries?.some((e) => /Stop now/.test(e.content)) ?? false, false);
}
{
	const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1", LETS_CODE_WRAP_TURNS: "2", LETS_CODE_FIRM_STOP: "1" });
	await edit(h, "calc.py");
	bash(h, "python3 test_t.py"); await result(h, "bash", "Ran 5 tests\n\nOK");
	advance(3 * 60_000);
	await turn(h); await turn(h); await turn(h);
	await edit(h, "calc.py");
	let stopped = false;
	for (let i = 0; i < 6; i++) { const r = await turn(h); if (r?.entries?.some((e) => /Stop now/.test(e.content))) stopped = true; }
	check("a source change after the wrap-up: no firm stop", stopped, false);
	const h2 = await load({ LETS_CODE_AGENT_GUARD_ON: "1", LETS_CODE_WRAP_TURNS: "2", LETS_CODE_FIRM_STOP: "1" });
	await edit(h2, "calc.py");
	bash(h2, "python3 test_t.py"); await result(h2, "bash", "Ran 5 tests\n\nOK");
	advance(3 * 60_000);
	await turn(h2); await turn(h2); await turn(h2);
	advance(4 * 60_000);
	const st2 = await turn(h2);
	check("4 minutes after the wrap-up without a source change: firm stop", st2?.entries?.some((e) => /Stop now/.test(e.content)), true);
}
{
	// opt-in firm stop needs the tests passing now
	const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1", LETS_CODE_WRAP_TURNS: "2", LETS_CODE_FIRM_STOP: "1" });
	await edit(h, "calc.py");
	bash(h, "python3 test_t.py"); await result(h, "bash", "Ran 5 tests\n\nOK");
	advance(3 * 60_000);
	let w = false;
	for (let i = 0; i < 5 && !w; i++) { const r = await turn(h); if (r?.entries?.some((e) => /finish with a short summary/.test(e.content))) w = true; }
	bash(h, "python3 test_t.py"); await result(h, "bash", "Ran 5 tests\n\nFAILED (failures=1)", true);
	bash(h, "python3 -c 'print(1)'"); await result(h, "bash", "1");
	let stopped = false;
	for (let i = 0; i < 8; i++) { const r = await turn(h); if (r?.entries?.some((e) => /Stop now/.test(e.content))) stopped = true; }
	advance(5 * 60_000);
	if ((await turn(h))?.entries?.some((e) => /Stop now/.test(e.content))) stopped = true;
	check("firm stop on, tests failing now: no firm stop", stopped, false);
}
{
	// opt-in firm stop: a test-file edit after the wrap-up also counts as work
	const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1", LETS_CODE_WRAP_TURNS: "2", LETS_CODE_FIRM_STOP: "1" });
	await edit(h, "calc.py");
	bash(h, "python3 test_t.py"); await result(h, "bash", "Ran 5 tests\n\nOK");
	advance(3 * 60_000);
	let w = false;
	for (let i = 0; i < 5 && !w; i++) { const r = await turn(h); if (r?.entries?.some((e) => /finish with a short summary/.test(e.content))) w = true; }
	await edit(h, "test_calc.py");
	bash(h, "python3 test_t.py"); await result(h, "bash", "Ran 6 tests\n\nOK");
	let stopped = false;
	for (let i = 0; i < 8; i++) { const r = await turn(h); if (r?.entries?.some((e) => /Stop now/.test(e.content))) stopped = true; }
	advance(5 * 60_000);
	if ((await turn(h))?.entries?.some((e) => /Stop now/.test(e.content))) stopped = true;
	check("firm stop on, a test-file edit after the wrap-up: no firm stop", stopped, false);
}

// --- test detection for unusual output
{
	const { mod } = await load({});
	check("all inline tests passed", mod.testStatus("checking...\nall inline tests passed"), 0);
	check("All 189 test assertions pass", mod.testStatus("All 189 test assertions pass"), 0);
	check("all checks passed, 0 failures is still green", mod.testStatus("all 30 checks passed, failures=0"), 0);
	check("all tests passed but 2 failed is not green", mod.testStatus("all tests passed except: 2 failed"), 2);
}
{
	// a run of a test file that prints no known summary: exit status and output decide
	const { mod } = await load({});
	const d = new mod.Detector();
	const run = (cmd, out, err = false) => { d.toolCall("bash", { command: cmd }); return d.toolResult("bash", err, out); };
	check("test file exits 0 with 'pass': green", [run("cd /w && python3 test_jpath.py", "ran the suite\nlooks good: pass"), d.passing], [0, true]);
	check("test file ends in AssertionError: red", [run("python3 test_jpath.py", "Traceback (most recent call last):\n  File \"test_jpath.py\", line 9\nAssertionError\n\nCommand exited with code 1", true), d.passing], [1, false]);
	check("ad-hoc heredoc is not a test run", [run("python3 - <<'EOF'\nassert 1\nEOF", "pass"), d.passing], [null, false]);
}


// --- v13: no firm stop right after a failed command
{
	const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1", LETS_CODE_WRAP_TURNS: "2", LETS_CODE_FIRM_STOP: "1" });
	await edit(h, "calc.py");
	bash(h, "python3 test_t.py"); await result(h, "bash", "Ran 5 tests\n\nOK");
	advance(3 * 60_000);
	for (let i = 0; i < 4; i++) await turn(h);
	bash(h, "python3 -c 'import calc'"); await result(h, "bash", '  File "/w/calc.py", line 218\n    return False\nIndentationError: unindent does not match\n\nCommand exited with code 1', true);
	let stopped = false;
	for (let i = 0; i < 8; i++) { const r = await turn(h); if (r?.entries?.some((e) => /Stop now/.test(e.content))) stopped = true; }
	check("last command failed (IndentationError): no firm stop", stopped, false);
	const st = await h.emit("agent_before_settle", {});
	check("finishing right after the failure: failed-check continuation", /reported a failure/.test(st?.entries?.[0]?.content ?? ""), true);
}

// --- verification means execution
{
	const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
	const ev = { systemPromptOptions: { sections: { tools: "x" } } };
	await h.emit("before_agent_start", ev);
	const sec = ev.systemPromptOptions.sections.lets_code_verification ?? "";
	check("prompt section: run before reasoning", /Run before you reason/.test(sec), true);
	check("prompt section: decide ambiguities once", /Decide ambiguities once/.test(sec), true);
	check("prompt section: edit tools, not rewriting scripts", /edit and write tools/.test(sec), true);
	check("other sections kept", ev.systemPromptOptions.sections.tools, "x");
	check("nothing edited: settles normally", await h.emit("agent_before_settle", {}), undefined);
	await edit(h, "calc.py");
	const r = await h.emit("agent_before_settle", {});
	check("edit then finish: continuation", r?.continue, true);
	check("asks for a real run", /no code has been executed/.test(r?.entries?.[0]?.content ?? ""), true);
	bash(h, "cat calc.py"); await result(h, "bash", "def f(): ...");
	check("reading the file is not execution", (await h.emit("agent_before_settle", {}))?.continue, true);
	check("capped at 2", await h.emit("agent_before_settle", {}), undefined);
}

// --- documentation and text edits do not ask for a run; config still does
{
	const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
	await edit(h, "docs/notes.md");
	check("markdown edit then finish: settles", await h.emit("agent_before_settle", {}), undefined);
	await edit(h, "docs/usage.rst");
	check("text edit then finish: settles", await h.emit("agent_before_settle", {}), undefined);
	await edit(h, "calc.py");
	check("a code edit still asks for a run", (await h.emit("agent_before_settle", {}))?.continue, true);
}
{
	const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
	await edit(h, "package.json");
	check("a config (.json) edit still asks for a run", (await h.emit("agent_before_settle", {}))?.continue, true);
}
{
	const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
	await edit(h, "calc.py");
	bash(h, "cd /w && python3 test_calc.py"); await result(h, "bash", "Ran 4 tests\n\nOK");
	check("edit, run, finish: settles", await h.emit("agent_before_settle", {}), undefined);
	await edit(h, "test_calc.py");
	check("test-file edit after the run: settles", await h.emit("agent_before_settle", {}), undefined);
	bash(h, "python3 - <<'EOF'\nimport calc\nEOF"); await result(h, "bash", "Traceback (most recent call last):\n  ...\nAssertionError", true);
	const r = await h.emit("agent_before_settle", {});
	check("last executed check failed: continuation", /reported a failure/.test(r?.entries?.[0]?.content ?? ""), true);
	bash(h, "python3 test_calc.py"); await result(h, "bash", "Ran 4 tests\n\nOK");
	check("rerun passes: settles", await h.emit("agent_before_settle", {}), undefined);
}

// --- only test runs count; probe/fuzz output changes nothing
{
	const { mod } = await load({});
	const d = new mod.Detector();
	const run = (cmd, out, err = false) => { d.toolCall("bash", { command: cmd }); return d.toolResult("bash", err, out); };
	run("python3 test_calc.py", "Ran 9 tests\n\nOK");
	check("fuzz 'fails: 16' after green: not a test run, still passing", [run("python3 fuzz_diff.py", "done, fails: 16"), d.passing], [null, true]);
	check("probe FAIL lines: not a test run, still passing", [run("python3 probe.py", "FAIL: x\nFAIL: y\nFAIL: z"), d.passing], [null, true]);
	check("a real test run still counts", [run("cd w && python3 -m pytest -q | tail -3", "2 failed, 7 passed in 0.1s", true), d.passing], [2, false]);
}
{
	const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
	for (const c of ["npm test", "npm run test", "go test ./...", "cargo test", "make check", "npx vitest run", "node --test", "bun test", "python3 tests/test_api.py", "node calc.test.mjs", "bash test.sh"])
		check(`v14: test command recognised: ${c}`, h.mod.TEST_RUN_RE.test(c), true);
}


// --- loops (rule 9): the same call returning the same result acts at every level
{
	let ids = 0;
	const loopCtx = () => { const c = { aborted: 0, said: [], hasUI: true, ui: { notify: (m) => c.said.push(m) }, abort() { c.aborted++; } }; return c; };
	// one call and its result; returns { blocked, note }
	const step = async (h, ctx, command, out) => {
		const id = `l${ids++}`;
		const ev = { type: "tool_call", toolName: "bash", toolCallId: id, input: { command, timeout: 30 } };
		const r = await h.handlers.tool_call(ev, ctx);
		if (r?.block) { await h.handlers.tool_result({ type: "tool_result", toolName: "bash", toolCallId: id, input: ev.input, content: [{ type: "text", text: r.reason }], isError: true }, ctx); return { blocked: true, note: false, reason: r.reason }; }
		const res = await h.handlers.tool_result({ type: "tool_result", toolName: "bash", toolCallId: id, input: ev.input, content: [{ type: "text", text: out }], isError: false }, ctx);
		const note = (res?.content ?? []).map((c) => c.text ?? "").join("").includes("returned the same result");
		return { blocked: false, note };
	};
	const A = "grep -c DONE .oracle/lead-build-7.log", B = "grep -n itemsMatching .oracle/lead-build-7.log";
	// the Inkling session: two greps alternating, both answering the same, no edit between
	for (const [label, env] of [["top session", {}], ["subagent", { LETS_CODE_SUBAGENT_DEPTH: "1" }]]) {
		const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1", ...env });
		const ctx = loopCtx();
		const seq = [];
		for (let i = 0; i < 14; i++) seq.push(await step(h, ctx, i % 2 ? B : A, "DONE itemsMatching"));
		check(`loop ${label}: no note on the first result of each call`, seq.slice(0, 2).map((r) => r.note), [false, false]);
		check(`loop ${label}: note on the 2nd identical result`, [seq[2].note, seq[3].note], [true, true]);
		check(`loop ${label}: calls run until 2 identical results each`, seq.slice(0, 4).every((r) => !r.blocked), true);
		check(`loop ${label}: the 3rd try of each is blocked`, [seq[4].blocked, seq[5].blocked], [true, true]);
		check(`loop ${label}: the block names the loop`, /same result 2 times/.test(seq[4].reason), true);
		check(`loop ${label}: aborted after 3 blocks in a row`, ctx.aborted >= 1 && seq[6].blocked, true);
		check(`loop ${label}: the person is told`, ctx.said.some((m) => /loop guard/.test(m)), true);
	}
	{
		// polling: the same command whose output changes is not a loop
		const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
		const ctx = loopCtx();
		const seq = [];
		for (let i = 0; i < 12; i++) seq.push(await step(h, ctx, "lets-code subagent status", `running, ${i * 10}s, ${i} tool calls`));
		check("loop: polling with changing output: no note, no block", seq.some((r) => r.note || r.blocked), false);
	}
	{
		// an edit in between: the next identical result starts over
		const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
		const ctx = loopCtx();
		const a = []; for (let i = 0; i < 3; i++) a.push(await step(h, ctx, "python3 test_x.py", "1 failed"));
		check("loop: run, note at the 2nd, the 3rd try blocked", a.map((r) => [r.note, r.blocked]), [[false, false], [true, false], [false, true]]);
		edit(h, "x.py");
		const b = []; for (let i = 0; i < 3; i++) b.push(await step(h, ctx, "python3 test_x.py", "1 failed"));
		check("loop: after an edit the count starts over", b.map((r) => [r.note, r.blocked]), [[false, false], [true, false], [false, true]]);
		check("loop: one block alone does not abort", ctx.aborted, 0);
	}
	{
		// a parallel batch: both calls announced before either result (note at the 3rd, no block: bookkeeping only)
		const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1", LETS_CODE_LOOP_NUDGE: "3", LETS_CODE_LOOP_STOP: "0" });
		const ctx = loopCtx();
		let notes = 0;
		for (let i = 0; i < 3; i++) {
			const e1 = { type: "tool_call", toolName: "read", toolCallId: `p${i}a`, input: { path: "a.txt" } }, e2 = { type: "tool_call", toolName: "read", toolCallId: `p${i}b`, input: { path: "b.txt" } };
			await h.handlers.tool_call(e1, ctx); await h.handlers.tool_call(e2, ctx);
			const r1 = await h.handlers.tool_result({ type: "tool_result", toolName: "read", toolCallId: e1.toolCallId, input: e1.input, content: [{ type: "text", text: "AAA" }], isError: false }, ctx);
			const r2 = await h.handlers.tool_result({ type: "tool_result", toolName: "read", toolCallId: e2.toolCallId, input: e2.input, content: [{ type: "text", text: i === 2 ? "B changed" : "BBB" }], isError: false }, ctx);
			notes += (r1?.content ? 1 : 0) * 10 + (r2?.content ? 1 : 0);
		}
		check("loop: a batch keeps each call's own result (a looped, b changed)", notes, 10);
	}
	{
		// thresholds: LETS_CODE_LOOP_STOP=0 never blocks, LETS_CODE_LOOP_NUDGE=0 adds no note
		const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1", LETS_CODE_LOOP_STOP: "0", LETS_CODE_LOOP_NUDGE: "off" });
		const ctx = loopCtx();
		const seq = []; for (let i = 0; i < 12; i++) seq.push(await step(h, ctx, A, "same"));
		check("loop: both steps off: nothing", seq.some((r) => r.note || r.blocked), false);
		const h2 = await load({ LETS_CODE_AGENT_GUARD_ON: "1", LETS_CODE_LOOP_NUDGE: "2", LETS_CODE_LOOP_STOP: "3" });
		const s2 = []; for (let i = 0; i < 4; i++) s2.push(await step(h2, loopCtx(), A, "same"));
		check("loop: thresholds from the environment", s2.map((r) => [r.note, r.blocked]), [[false, false], [true, false], [true, false], [false, true]]);
	}
}

// --- 2026-12 log review (227 Inkling sessions): bash is how files change; images; decay; per-prompt state
{
	let ids = 0;
	const mkCtx = () => { const c = { aborted: 0, said: [], hasUI: true, ui: { notify: (m) => c.said.push(m) }, abort() { c.aborted++; } }; return c; };
	const noted = (res) => (res?.content ?? []).map((c) => c.text ?? "").join("").includes("returned the same result");
	// one call of any tool and its result (content: a string or content parts); returns { blocked, note }
	const call = async (h, ctx, toolName, input, content, isError = false) => {
		const id = `b${ids++}`;
		const ev = { type: "tool_call", toolName, toolCallId: id, input: { ...input } };
		const r = await h.handlers.tool_call(ev, ctx);
		const parts = (c) => (typeof c === "string" ? [{ type: "text", text: c }] : c);
		if (r?.block) { await h.handlers.tool_result({ type: "tool_result", toolName, toolCallId: id, input: ev.input, content: parts(r.reason), isError: true }, ctx); return { blocked: true, note: false, reason: r.reason }; }
		const res = await h.handlers.tool_result({ type: "tool_result", toolName, toolCallId: id, input: ev.input, content: parts(content), isError }, ctx);
		return { blocked: false, note: noted(res), res };
	};
	const sh = (h, ctx, command, out, isError = false) => call(h, ctx, "bash", { command, timeout: 30 }, out, isError);
	const A = "grep -c DONE .oracle/lead-build-7.log", B = "cat .oracle/lead-build-7.log | tail -3";
	const flags = (rs) => rs.map((r) => [r.note, r.blocked]);
	{
		// a bash call that may write a file is a file change: the count starts over
		for (const w of ["sed -i 's/a/b/' src/x.py", "cat > src/x.py <<'EOF'\nprint(1)\nEOF", "python3 fix.py", "echo done >> build.log", "mv a.py b.py", "git checkout -- src/x.py"]) {
			const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
			const ctx = mkCtx();
			const a = [await sh(h, ctx, A, "0"), await sh(h, ctx, A, "0")];
			await sh(h, ctx, w, "");
			a.push(await sh(h, ctx, A, "0"));
			check(`loop: a bash write in between starts the count over (${w.split(" ")[0]} ${w.split(" ")[1]})`, flags(a), [[false, false], [true, false], [false, false]]);
		}
		// read-only bash calls in between change nothing: the 3rd try is still blocked
		for (const r of [B, "ls -la src", "sed -n '1,20p' src/x.py", "git status", "git log --oneline | head -5", "find . -name '*.py' 2>/dev/null | wc -l", "cd src && grep -rn foo . >/dev/null 2>&1; echo $?"]) {
			const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
			const ctx = mkCtx();
			const a = [await sh(h, ctx, A, "0"), await sh(h, ctx, A, "0")];
			await sh(h, ctx, r, "x");
			a.push(await sh(h, ctx, A, "0"));
			check(`loop: a read-only bash call in between does not (${r.split(" ").slice(0, 2).join(" ")})`, flags(a), [[false, false], [true, false], [false, true]]);
		}
		// a writing command's own run does not hide its own loop
		const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
		const ctx = mkCtx();
		const a = []; for (let i = 0; i < 3; i++) a.push(await sh(h, ctx, "npm run build > build.log 2>&1; tail -1 build.log", "error TS2304"));
		check("loop: a command that writes still loops on its own", flags(a), [[false, false], [true, false], [false, true]]);
	}
	{
		const { mod } = await load({});
		const ro = (c) => mod.bashWrites(c) === null;
		for (const c of ["grep -n foo a.txt", "rg foo src", "cat a | head -3", "ls", "sed -n 5p f", "tail -f x", "wc -l f", "find . -type f", "git diff HEAD~1", "git show HEAD:f", "git branch -a", "echo hi", "pwd", "stat f", "file f", "which node", "cat f 2>/dev/null", "grep 'a > b' f", "echo x >/dev/null"])
			check(`bashWrites: read-only: ${c}`, ro(c), true);
		for (const c of ["echo x > f", "echo x >> f", "sed -i s/a/b/ f", "tee f", "mv a b", "cp a b", "rm f", "python3 x.py", "node x.js", "cat <<EOF > f\nx\nEOF", "find . -name x -delete", "find . -exec rm {} +", "git branch new", "git stash", "git diff --output=p", "ls $(cat f)", "X=1 ls", "make", "cmd &> f", "awk '{print > \"f\"}' g"])
			check(`bashWrites: may write: ${c.replace(/\n/g, " ")}`, ro(c), false);
		check("bashWrites: names what a redirect, sed -i and cp write", mod.bashWrites("sed -i '' 's/a/b/' src/a.py && cp src/a.py src/b.py; echo x > 'c d.py'").paths, ["src/a.py", "src/b.py", "c d.py"]);
		check("bashWrites: names what a script opens for writing", mod.bashWrites("python3 - <<'EOF'\ns = open('calc.py').read()\nopen('calc.py', 'w').write(s)\nEOF").inner, ["calc.py"]);
	}
	{
		// images are compared by their data: a new picture is a new result
		const img = (data) => [{ type: "text", text: "Read image file [image/png]" }, { type: "image", data, mimeType: "image/png" }];
		const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
		const ctx = mkCtx();
		const a = []; for (const d of ["AAAA", "BBBB", "CCCC", "DDDD"]) a.push(await call(h, ctx, "read", { path: "out.png" }, img(d)));
		check("loop: a re-read of an image that changed is not a loop", flags(a), [[false, false], [false, false], [false, false], [false, false]]);
		const b = []; for (let i = 0; i < 3; i++) b.push(await call(h, ctx, "read", { path: "same.png" }, img("SAME")));
		check("loop: the identical image read again is", flags(b), [[false, false], [true, false], [false, true]]);
		// render, read, tweak, render again, read again: nothing flagged
		const g = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
		const c = [];
		for (let i = 0; i < 5; i++) {
			c.push(await sh(g, ctx, "python3 render.py", "wrote out.png"));
			c.push(await call(g, ctx, "read", { path: "out.png" }, img(`frame${i}`)));
			c.push(await sh(g, ctx, `sed -i 's/width=${i}/width=${i + 1}/' render.py`, ""));
		}
		check("loop: render, read, tweak, render again: nothing flagged", c.some((r) => r.note || r.blocked), false);
	}
	{
		// decay: the last identical result has to be among the last 20 results
		for (const [others, want] of [[19, true], [20, false]]) {
			const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
			const ctx = mkCtx();
			await sh(h, ctx, A, "0"); await sh(h, ctx, A, "0");
			for (let i = 0; i < others; i++) await sh(h, ctx, `sed -n '${i}p' notes.txt`, `line ${i}`);
			check(`loop: ${others} other results since: ${want ? "still a loop" : "forgotten"}`, (await sh(h, ctx, A, "0")).blocked, want);
		}
	}
	{
		// a new prompt and a compaction clear loop state
		for (const [label, ev, e] of [["a new prompt (input)", "input", { text: "next", source: "interactive" }], ["a new prompt (before_agent_start)", "before_agent_start", { prompt: "next" }], ["a compaction", "session_compact", {}]]) {
			const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
			const ctx = mkCtx();
			await sh(h, ctx, A, "0"); await sh(h, ctx, A, "0");
			await h.emit(ev, e);
			check(`loop: ${label} starts the count over`, flags([await sh(h, ctx, A, "0")]), [[false, false]]);
		}
		const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
		const ctx = mkCtx();
		await sh(h, ctx, A, "0"); await sh(h, ctx, A, "0");
		await h.emit("input", { text: "note from an extension", source: "extension" });
		check("loop: what an extension sends is not a new prompt", (await sh(h, ctx, A, "0")).blocked, true);
	}
	{
		// 8 blocks within one prompt abort too, even when never 3 in a row
		const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
		const ctx = mkCtx();
		await sh(h, ctx, A, "0"); await sh(h, ctx, A, "0");
		const at = [];
		for (let i = 0; i < 8; i++) {
			const r = await sh(h, ctx, A, "0");
			at.push([r.blocked, ctx.aborted]);
			await sh(h, ctx, `grep -c DONE part${i}.log`, `${i}`);   // a variant with a new result: "in a row" starts over
		}
		check("loop: variant rotation: no abort for 7 blocks, abort at the 8th", at, [...Array(7).fill([true, 0]), [true, 1]]);
		const g = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
		const cg = mkCtx();
		await sh(g, cg, A, "0"); await sh(g, cg, A, "0");
		for (let i = 0; i < 12; i++) {
			await sh(g, cg, A, "0");
			await sh(g, cg, `grep -c DONE part${i}.log`, `${i}`);
			if (i % 4 === 3) { await g.emit("before_agent_start", { prompt: "next" }); await sh(g, cg, A, "0"); await sh(g, cg, A, "0"); }
		}
		check("loop: the total is per prompt", cg.aborted, 0);
	}
}

// --- rules 5 and 6 see edits made through bash
{
	const settle = async (h) => (await h.emit("agent_before_settle", {}))?.entries?.[0]?.content ?? "";
	for (const [label, cmd] of [["a heredoc into a file", "cat > src/calc.py <<'EOF'\ndef f(): return 1\nEOF"], ["sed -i", "sed -i 's/1/2/' src/calc.py"], ["a redirect", "printf 'x = 1\\n' > config.py"], ["tee", "echo 'x = 1' | tee settings.py"], ["a script that rewrites it", "python3 - <<'EOF'\nimport re\ns = open('src/calc.py').read()\nopen('src/calc.py', 'w').write(re.sub('1', '2', s))\nEOF"]]) {
		const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
		bash(h, cmd); await result(h, "bash", "(no output)");
		check(`bash edit (${label}) then finish: asks for a real run`, /no code has been executed/.test(await settle(h)), true);
		bash(h, "python3 -c 'import calc'"); await result(h, "bash", "ok");
		check(`bash edit (${label}), then a run: settles`, await h.emit("agent_before_settle", {}), undefined);
	}
	for (const [label, cmd] of [["a temp file", "cat > /tmp/probe.py <<'EOF'\nprint(1)\nEOF"], ["a test file", "cat > tests/test_calc.py <<'EOF'\nassert 1\nEOF"], ["a document", "echo '- done' >> NOTES.md"], ["a command's output", "grep -rn TODO src > todo.log"], ["/dev/null", "ls missing 2>/dev/null >/dev/null"], ["a read-only command", "grep -n 'open(\"calc.py\", \"w\")' src/tool.py"]]) {
		const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
		bash(h, cmd); await result(h, "bash", "(no output)");
		check(`bash write to ${label}: not a source edit, settles`, await h.emit("agent_before_settle", {}), undefined);
	}
	{
		const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
		bash(h, "cat > calc.py <<'EOF'\nprint(1)\nEOF\npython3 calc.py"); await result(h, "bash", "1");
		check("bash edit and a run in one call: settles", await h.emit("agent_before_settle", {}), undefined);
		bash(h, "sed -i 's/1/2/' calc.py && python3 -m pytest -q"); await result(h, "bash", "3 passed in 0.1s");
		check("sed -i and the tests in one call: settles", await h.emit("agent_before_settle", {}), undefined);
	}
	{
		// rule 5 counts edit and write calls only: bash edits (a scratch file, a rewrite the model then checks) do not remind
		const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
		for (let i = 0; i < 3; i++) { bash(h, `sed -i 's/a${i}/b/' src/calc.py`); await result(h, "bash", "(no output)"); }
		bash(h, "cat > scratch.mjs <<'EOF'\nx = 1\nEOF"); await result(h, "bash", "(no output)");
		check("4 bash edits without a test run: no test reminder", await turn(h), undefined);
		// rule 6: a rewrite by script and a run after it in the same command is a run (cards/b2 ts-word-tiles)
		const r = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
		bash(r, "python3 - <<'EOF'\nsrc = open('tiles.ts').read()\nopen('tiles.ts','w').write(src.replace('export ', ''))\nEOF\nnode tiles.ts && node ledger.mjs oracle check o.json"); await result(r, "bash", "Nan 32");
		check("script rewrite then a run in one command: settles", await r.emit("agent_before_settle", {}), undefined);
		const r2 = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
		bash(r2, "python3 - <<'EOF'\nsrc = open('tiles.ts').read()\nopen('tiles.ts','w').write(src.replace('export ', ''))\nEOF"); await result(r2, "bash", "(no output)");
		check("script rewrite alone: still asked for a run", /no code has been executed/.test((await r2.emit("agent_before_settle", {}))?.entries?.[0]?.content ?? JSON.stringify(await r2.emit("agent_before_settle", {}) ?? "")), true);
		const g = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
		for (let i = 0; i < 4; i++) { bash(g, `python3 run.py --seed ${i} > out${i}.log 2>&1`); await result(g, "bash", "(no output)"); }
		check("runs that redirect their output: no test reminder", await turn(g), undefined);
	}
}

// --- rule 6: "FAIL" in the output of a command that succeeded is not a failed check
{
	const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
	bash(h, "python3 summarise.py results/"); await result(h, "bash", "suite      PASS  FAIL\nparser       12     0\nAssertionError cases covered: 4");
	check("a report that prints FAIL, exit 0, not a test run: settles", await h.emit("agent_before_settle", {}), undefined);
	bash(h, "node scripts/lint.js | grep -c FAILED"); await result(h, "bash", "0 FAILED");
	check("a count of FAILED lines, exit 0: settles", await h.emit("agent_before_settle", {}), undefined);
	bash(h, "python3 summarise.py results/"); await result(h, "bash", "Traceback (most recent call last):\n  ...\nKeyError: 'x'\n\nCommand exited with code 1", true);
	check("the same command exiting non-zero with a traceback: failed check", /reported a failure/.test((await h.emit("agent_before_settle", {}))?.entries?.[0]?.content ?? ""), true);
	bash(h, "bash test.sh"); await result(h, "bash", "case 1 ok\ncase 2 FAIL");
	check("a test run that prints FAIL, exit 0: failed check", /reported a failure/.test((await h.emit("agent_before_settle", {}))?.entries?.[0]?.content ?? ""), true);
}

// --- rule 1: a whole-disk search that timed out is told to narrow down, not to raise the timeout
{
	const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1", LETS_CODE_BASH_TIMEOUT: "120", LETS_CODE_DISK_SCAN: "0" });
	const last = (r) => r?.content?.at(-1)?.text ?? "";
	bash(h, "find / -name 'settings.json' 2>/dev/null");
	const r = await result(h, "bash", "Command timed out after 120 seconds", true);
	check("disk scan stopped by the default timeout: hint to narrow the search", /search the project or a named directory instead/.test(last(r)), true);
	check("disk scan stopped by the default timeout: no 'larger timeout' hint", /rerun with a larger/.test(last(r)), false);
	bash(h, "grep -rn token ~", { timeout: 600 });
	check("disk scan stopped by the model's own timeout: the same hint", /search the project or a named directory instead/.test(last(await result(h, "bash", "Command timed out after 600 seconds", true))), true);
	bash(h, "find ./src -name '*.ts' | xargs wc -l");
	check("a project search stopped by the default: the 'larger timeout' hint", /rerun with a larger `timeout`/.test(last(await result(h, "bash", "Command timed out after 120 seconds", true))), true);
}

// --- per-task state starts again with each prompt
{
	const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1", LETS_CODE_WRAP_TURNS: "2" });
	await edit(h, "calc.py");
	await h.emit("agent_before_settle", {}); await h.emit("agent_before_settle", {});
	check("verify nudge: capped at 2 within a prompt", await h.emit("agent_before_settle", {}), undefined);
	await h.emit("before_agent_start", { prompt: "now do the next thing", systemPromptOptions: { sections: {} } });
	check("a new prompt: the verify cap starts again", (await h.emit("agent_before_settle", {}))?.continue, true);
	bash(h, "python3 test_t.py"); await result(h, "bash", "Ran 5 tests\n\nOK");
	advance(6 * 60_000);
	check("wrap-up in the first task", /finish with a short summary/.test((await turn(h))?.entries?.[0]?.content ?? ""), true);
	check("wrap-up: once per task", await turn(h), undefined);
	await h.emit("input", { text: "another task", source: "interactive" });
	advance(6 * 60_000);
	check("a new prompt: the last task's green run does not carry over", await turn(h), undefined);
	bash(h, "python3 test_t.py"); await result(h, "bash", "Ran 5 tests\n\nOK");
	advance(6 * 60_000);
	check("a new prompt: the wrap-up can come again after its own green run", /finish with a short summary/.test((await turn(h))?.entries?.[0]?.content ?? ""), true);
	const g = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
	let n = 0;
	for (let i = 0; i < 18; i++) { await edit(g, "calc.py"); if ((await turn(g))?.entries?.length) n++; }
	check("test reminder: capped at 5 within a prompt", n, 5);
	await g.emit("input", { text: "go on", source: "rpc" });
	for (let i = 0; i < 3; i++) await edit(g, "calc.py");
	check("a new prompt: the test reminder cap starts again", /Run your tests now/.test((await turn(g))?.entries?.[0]?.content ?? ""), true);
}

// --- silent autopilot: turns in a row that call tools with no thinking and no text
{
	let ids = 0;
	// one assistant turn with one bash call: message_end, the call, its result, turn_end; returns the note on the result
	const bareTurn = async (h, parts = []) => {
		const id = `a${ids++}`;
		const message = { role: "assistant", stopReason: "toolUse", content: [...parts, { type: "toolCall", id, name: "bash", arguments: { command: `sed -n '${ids}p' f` } }] };
		await h.emit("message_end", { message });
		const input = { command: `sed -n '${ids}p' f`, timeout: 30 };
		await h.handlers.tool_call({ type: "tool_call", toolName: "bash", toolCallId: id, input }, {});
		const res = await h.handlers.tool_result({ type: "tool_result", toolName: "bash", toolCallId: id, input, content: [{ type: "text", text: `line ${ids}` }], isError: false }, {});
		await h.emit("turn_end", { message, toolResults: [] });
		return (res?.content ?? []).map((c) => c.text ?? "").join("");
	};
	const run = async (h, n, parts) => { const at = []; for (let i = 1; i <= n; i++) if (/without stating your reasoning/.test(await bareTurn(h, parts))) at.push(i); return at; };
	{
		const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
		const notes = [];
		for (let i = 1; i <= 111; i++) { const t = await bareTurn(h); if (t) notes.push([i, t]); }
		check("autopilot: a note at 30 bare turns, again at 70 and 110", notes.map(([i]) => i), [30, 70, 110]);
		check("autopilot: the note keeps the result and says what to do", notes[0][1], "line 30\nlets-code: you have run 30 tool calls without stating your reasoning. State in two lines what you have established and what is left, then write the deliverable or finish.");
		check("autopilot: top session: the 3rd note is the same advice", /write the deliverable or finish/.test(notes[2][1]), true);
	}
	{
		const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
		check("autopilot: 29 bare turns: nothing", await run(h, 29), []);
		await bareTurn(h, [{ type: "text", text: "The config is read in load(); next the caller." }]);
		check("autopilot: a turn with text starts the count over", await run(h, 30), [30]);
		const g = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
		check("autopilot: turns with thinking are not bare", await run(g, 45, [{ type: "thinking", thinking: "the caller passes None here" }]), []);
		check("autopilot: empty thinking and whitespace text are", await run(g, 30, [{ type: "thinking", thinking: "" }, { type: "text", text: "\n" }]), [30]);
		const o = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
		o.pi.level = "off";
		check("autopilot: thinking level off: no note", await run(o, 80), []);
		const p = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
		await run(p, 29);
		await p.emit("input", { text: "next", source: "interactive" });
		check("autopilot: a new prompt starts the count over", await run(p, 30), [30]);
	}
	for (const off of ["0", "off"]) {
		const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1", LETS_CODE_AUTOPILOT_TURNS: off });
		check(`autopilot: LETS_CODE_AUTOPILOT_TURNS=${off}: no note`, await run(h, 120), []);
	}
	{
		const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1", LETS_CODE_AUTOPILOT_TURNS: "5" });
		check("autopilot: the knob sets the first note, the repeat stays 40", await run(h, 46), [5, 45]);
		const s = await load({ LETS_CODE_AGENT_GUARD_ON: "1", LETS_CODE_SUBAGENT_DEPTH: "1" });
		const notes = [];
		for (let i = 1; i <= 110; i++) { const t = await bareTurn(s); if (t) notes.push(t); }
		check("autopilot: subagent: notes 1 and 2 advise, the 3rd asks for the report now", notes.map((t) => /Finish with your report now/.test(t)), [false, false, true]);
		const log = join(work, "autopilot.log");
		const l = await load({ LETS_CODE_AGENT_GUARD_ON: "1", LETS_CODE_AGENT_GUARD_LOG: log });
		await run(l, 30);
		check("autopilot: logged", readFileSync(log, "utf8").split("\n").filter(Boolean).map((x) => JSON.parse(x)).filter((e) => e.event === "autopilot-note").map((e) => [e.bare, e.n]), [[30, 1]]);
	}
}

// --- whole-disk scans are blocked unless the call sets its own timeout
{
	const tryCall = async (h, command, input = {}) => {
		const ev = { type: "tool_call", toolName: "bash", toolCallId: "d", input: { command, ...input } };
		const r = await h.handlers.tool_call(ev, {});
		return r?.block ? r.reason : null;
	};
	const REASON = "lets-code: searching the whole disk or home directory takes minutes; search the project or a named directory instead.";
	const log = join(work, "scan.log");
	const h = await load({ LETS_CODE_AGENT_GUARD_ON: "1", LETS_CODE_AGENT_GUARD_LOG: log });
	for (const c of ["find / -name x", "grep -rn foo ~", "find ~ -name '*.py' 2>/dev/null | head", "find $HOME -type f -name x", `find "${homedir()}" -name x`, `grep -R token ${homedir()}/`, "rg foo /", "rg -l foo ~/", "cd /w && sudo find / -name x", "grep -rIl --include='*.py' foo /", "find -L / -maxdepth 4 -name x"])
		check(`disk scan blocked: ${c}`, await tryCall(h, c), REASON);
	for (const c of ["find ./src", "find . -name x", "grep -r foo /Users/x/project", "grep -rn foo ~/project", `find ${homedir()}/work -name x`, "rg foo src", "grep foo ~/.bashrc", "ls /", "find /etc -name hosts", "grep -rn '/' src", "echo 'find / -name x'", "cat <<'EOF'\nfind / -name x\nEOF", "git grep -n foo"])
		check(`disk scan: allowed: ${c.replace(/\n/g, " ")}`, await tryCall(h, c), null);
	check("disk scan: allowed with the call's own timeout", [await tryCall(h, "find / -name x", { timeout: 600 }), await tryCall(h, "grep -rn foo ~", { timeout: 30 })], [null, null]);
	check("disk scan: logged", readFileSync(log, "utf8").split("\n").filter(Boolean).map((x) => JSON.parse(x)).filter((e) => e.event === "disk-scan-block").length, 11);
	{
		// a Windows home (C:\\Users\\x): written with either slash, quoted or not (the shell reader eats a bare backslash)
		const keep = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
		const w = await load({ LETS_CODE_AGENT_GUARD_ON: "1", HOME: "C:\\Users\\x", USERPROFILE: "C:\\Users\\x" });
		for (const c of ['find "C:\\Users\\x" -name x', "grep -R token C:\\Users\\x/", "find C:/Users/x -name x", "find C:/ -name x"])
			check(`disk scan blocked (windows home): ${c}`, await tryCall(w, c), REASON);
		for (const c of ["find C:/Users/x/work -name x", 'grep -r foo "C:\\Users\\x\\project"'])
			check(`disk scan: allowed (windows home): ${c}`, await tryCall(w, c), null);
		for (const [k, v] of Object.entries(keep)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
	}
	// a blocked call leaves no trace in the other rules: it never ran
	const b = await load({ LETS_CODE_AGENT_GUARD_ON: "1" });
	await edit(b, "calc.py"); bash(b, "python3 test_t.py"); await result(b, "bash", "Ran 4 tests\n\nOK");
	const ev = { type: "tool_call", toolName: "bash", toolCallId: "blk", input: { command: "find / -name '*.py' > all.py" } };
	const r = await b.handlers.tool_call(ev, {});
	check("disk scan: the block's own result is not rewritten", await b.handlers.tool_result({ type: "tool_result", toolName: "bash", toolCallId: "blk", input: ev.input, content: [{ type: "text", text: r.reason }], isError: true }, {}), undefined);
	check("disk scan: a blocked call is not an edit or a failed check", await b.emit("agent_before_settle", {}), undefined);
	check("disk scan: no default timeout set on a blocked call", ev.input.timeout, undefined);
	for (const off of ["0", "off"]) {
		const o = await load({ LETS_CODE_AGENT_GUARD_ON: "1", LETS_CODE_DISK_SCAN: off });
		check(`disk scan: LETS_CODE_DISK_SCAN=${off}: allowed`, [await tryCall(o, "find / -name x"), await tryCall(o, "grep -rn foo ~")], [null, null]);
	}
}

rmSync(work, { recursive: true, force: true });
console.log(`${n - fail}/${n} checks passed`);
process.exit(fail ? 1 : 0);
