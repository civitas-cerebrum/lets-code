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
	for (const k of ["LETS_CODE_AGENT_GUARD_ON", "LETS_CODE_BASH_TIMEOUT", "LETS_CODE_WRAP_TURNS", "LETS_CODE_WRAP_MINUTES", "LETS_CODE_AGENT_GUARD_LOG", "LETS_CODE_FIRM_STOP", "LETS_CODE_LOOP_NUDGE", "LETS_CODE_LOOP_STOP", "LETS_CODE_SUBAGENT_DEPTH"]) delete process.env[k];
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


// --- loops (rule 16): the same call returning the same result acts at every level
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

rmSync(work, { recursive: true, force: true });
console.log(`${n - fail}/${n} checks passed`);
process.exit(fail ? 1 : 0);
