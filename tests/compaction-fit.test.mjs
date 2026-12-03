#!/usr/bin/env node
// Unit test for the compaction fit extension that lets-code writes
// (~/.pi/agent/extensions/lets-code/compaction-fit.ts). Drives it with a fake
// server that refuses any request larger than its window, as vLLM does
// ("maximum context length is 262144 tokens ... reduce the length"). Needs
// Node >= 22.6.
//
//   tests/compaction-fit.test.mjs [path/to/lets-code/compaction-fit.ts]
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const extPath = process.argv[2] ?? join(homedir(), ".pi/agent/extensions/lets-code/compaction-fit.ts");
const work = mkdtempSync(join(tmpdir(), "compaction-fit-test-"));
const src = readFileSync(extPath, "utf8").replace(/^import type .*$/m, "");
let fail = 0, n = 0;
function check(name, got, want) {
	n++;
	if (JSON.stringify(got) !== JSON.stringify(want)) { fail++; console.log(`FAIL ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
}
let loads = 0;
async function load(env = {}) {
	delete process.env.LETS_CODE_COMPACTION_FIT;
	Object.assign(process.env, env);
	const f = join(work, `fit-${loads++}.ts`);
	writeFileSync(f, src);
	return import(pathToFileURL(f).href);
}

// pi's serializer, as far as size goes: one line per message
const serializeConversation = (ms) => ms.map((m) => `[${m.role}]: ${typeof m.content === "string" ? m.content : m.content.map((c) => c.text ?? "").join("")}`).join("\n\n");
const convertToLlm = (ms) => ms;
// the server: tokens at `cpt` characters each; refuses input + output over the window
function server(window, cpt = 3) {
	const calls = [];
	const ask = (msgs, prev, maxOut) => {
		const input = Math.ceil((serializeConversation(msgs).length + String(prev ?? "").length + 3000) / cpt);
		calls.push({ input, maxOut, n: msgs.length, prev: prev ?? null });
		if (input + maxOut > window) throw new Error(`Summarization failed: 400: {"message":"This model's maximum context length is ${window} tokens. However, you requested ${maxOut} output tokens and your prompt contains at least ${input} input tokens. Please reduce the length of the input prompt"}`);
		return `summary of ${msgs.map((m) => m.id).join(",")}${prev ? ` after (${prev})` : ""}`;
	};
	// as pi: its own cap, then the level's samplingParams merged over it
	const maxOutOf = (model, reserve, level) => {
		const q = model.samplingParamsByThinkingLevel?.[level] ?? (level === "max" ? model.samplingParamsByThinkingLevel?.xhigh : undefined);
		return q?.max_tokens ?? Math.min(Math.floor(0.8 * reserve), model.maxTokens);
	};
	return {
		calls,
		deps: {
			serializeConversation, convertToLlm,
			generateSummary: async (msgs, model, reserve, _k, _h, _s, _ci, prev, level) => ask(msgs, prev, maxOutOf(model, reserve, level)),
			compact: async (prep, model, _k, _h, _ci, _s, level) => ({ summary: ask(prep.messagesToSummarize, prep.previousSummary, maxOutOf(model, prep.settings.reserveTokens, level)), firstKeptEntryId: prep.firstKeptEntryId, tokensBefore: prep.tokensBefore, details: { kept: prep.marker } }),
		},
	};
}
const msg = (id, chars) => ({ id, role: id % 2 ? "assistant" : "user", content: [{ type: "text", text: "x".repeat(chars) }] });
const model = { contextWindow: 262144, maxTokens: 32768 };
const prep = (msgs, extra = {}) => ({ messagesToSummarize: msgs, turnPrefixMessages: [], isSplitTurn: false, firstKeptEntryId: "keep-1", tokensBefore: 250000, fileOps: {}, settings: { reserveTokens: 49152, keepRecentTokens: 20000 }, marker: "pi-prep", ...extra });
// the session from the report: ~248k tokens of history in a 262k window
const big = Array.from({ length: 120 }, (_, i) => msg(i, 6000 + (i % 7) * 100));

const m = await load();
{
	// what pi does on its own: one request with all of it, refused
	const s = server(262144);
	let err = "";
	try { await s.deps.compact(prep(big), model); } catch (e) { err = String(e.message); }
	check("pi's single request is refused (the reported failure)", /maximum context length/.test(err), true);
}
{
	const s = server(262144);
	const r = await m.fitCompaction(prep(big), model, {}, s.deps);
	check("parts: more than one request", s.calls.length > 1, true);
	check("parts: every request fits the window", s.calls.every((c) => c.input + c.maxOut <= 262144), true);
	check("parts: every message summarized once, in order", s.calls.flatMap((c, i) => Array.from({ length: c.n }, () => i)).length, big.length);
	check("parts: each part carries the summary before it", s.calls.slice(1).every((c) => c.prev !== null), true);
	check("parts: the last goes through pi's compact with pi's preparation", [r.firstKeptEntryId, r.tokensBefore, r.details.kept], ["keep-1", 250000, "pi-prep"]);
	check("parts: the summary covers the first message", /summary of 0,/.test(r.summary), true);
}
{
	const s = server(262144);
	check("a conversation that fits is left to pi", await m.fitCompaction(prep(big.slice(0, 20)), model, {}, s.deps), undefined);
	check("... and nothing is sent", s.calls.length, 0);
	check("nothing to summarize: left to pi", await m.fitCompaction(prep([]), model, {}, s.deps), undefined);
}
{
	// the server counts 2 characters a token (denser than the estimate): halved parts until they fit
	const s = server(262144, 2);
	const r = await m.fitCompaction(prep(big), model, {}, s.deps);
	check("denser tokens: refused parts are retried smaller and succeed", typeof r.summary, "string");
	check("denser tokens: some request was refused first", s.calls.some((c) => c.input + c.maxOut > 262144), true);
}
{
	// an error that is not about size is not retried
	const s = server(262144);
	const deps = { ...s.deps, generateSummary: async () => { throw new Error("401 unauthorized"); } };
	let err = "";
	try { await m.fitCompaction(prep(big), model, {}, deps); } catch (e) { err = e.message; }
	check("other errors pass through unchanged", err, "401 unauthorized");
}
{
	// one message larger than a whole request is clipped, head and tail kept
	const s = server(262144);
	const huge = [msg(0, 100), { id: 1, role: "toolResult", content: [{ type: "text", text: "H".repeat(500) + "y".repeat(1500000) + "T".repeat(500) }] }, msg(2, 100)];
	const r = await m.fitCompaction(prep(huge), model, {}, s.deps);
	check("a message larger than a request: summarized within the window", s.calls.every((c) => c.input + c.maxOut <= 262144) && typeof r.summary === "string", true);
	const c = m.clip(huge[1], 1000);
	check("clip keeps head and tail and names the cut", [c.content[0].text.startsWith("H"), c.content[0].text.endsWith("T"), /characters cut/.test(c.content[0].text), c.content[0].text.length < 1100], [true, true, true, true]);
	check("clip leaves image data alone", m.clip({ content: [{ type: "image", data: "z".repeat(5000) }] }, 10).content[0].data.length, 5000);
}
{
	// the reported failure: xhigh sends its own max_tokens 49152 (samplingParamsByThinkingLevel), and a
	// conversation that fits pi's 32768 cap was left to pi: 212,993 + 49,152 = 262,145, refused
	const xm = { ...model, samplingParamsByThinkingLevel: { xhigh: { thinking_token_budget: 32768, max_tokens: 49152, max_completion_tokens: 49152 } } };
	const mid = Array.from({ length: 106 }, (_, i) => msg(i, 6000));   // ~213k tokens at 3 characters a token
	const s0 = server(262144);
	let err = "";
	try { await s0.deps.compact(prep(mid), xm, undefined, undefined, undefined, undefined, "xhigh"); } catch (e) { err = String(e.message); }
	check("xhigh: pi's single request is refused (the reported failure)", /requested 49152 output tokens/.test(err), true);
	const s = server(262144);
	const r = await m.fitCompaction(prep(mid), xm, {}, s.deps, { thinkingLevel: "xhigh" });
	check("xhigh: summarized in parts", s.calls.length > 1, true);
	check("xhigh: every request fits with the 49152 the level sends", s.calls.every((c) => c.maxOut === 49152 && c.input + c.maxOut <= 262144), true);
	check("xhigh: the compaction is pi's", r?.firstKeptEntryId, "keep-1");
	const s2 = server(262144);
	await m.fitCompaction(prep(mid), xm, {}, s2.deps, { thinkingLevel: "max" });
	check("max clamps to xhigh: sized for 49152 too", s2.calls.length > 1 && s2.calls.every((c) => c.input + c.maxOut <= 262144), true);
	const s3 = server(262144);
	check("high (pi's 32768 cap): the same conversation still fits one request, left to pi", await m.fitCompaction(prep(mid), xm, {}, s3.deps, { thinkingLevel: "high" }), undefined);
	check("levelCap: xhigh, max, high, none", [m.levelCap(xm, "xhigh"), m.levelCap(xm, "max"), m.levelCap(xm, "high"), m.levelCap(model, "xhigh")], [49152, 49152, 0, 0]);
}
check("size errors are recognised", [m.isTooLong(new Error("This model's maximum context length is 262144 tokens")), m.isTooLong(new Error("401"))], [true, false]);
{
	// the pi hook: hands pi a compaction; a missing auth or LETS_CODE_COMPACTION_FIT=0 leaves pi's own
	const s = server(262144);
	m.setDeps(s.deps);
	const handlers = {};
	m.default({ on: (ev, h) => { handlers[ev] = h; }, getThinkingLevel: () => "medium" });
	const said = [];
	const ctx = (ok) => ({ model, hasUI: true, ui: { notify: (t) => said.push(t) }, modelRegistry: { getApiKeyAndHeaders: async () => (ok ? { ok: true, apiKey: "k" } : { ok: false, error: "no key" }) } });
	const out = await handlers.session_before_compact({ preparation: prep(big), signal: new AbortController().signal }, ctx(true));
	check("hook: returns pi's compaction", out?.compaction?.firstKeptEntryId, "keep-1");
	check("hook: tells the person it compacts in parts", /compacting in \d+ parts/.test(said[0] ?? ""), true);
	check("hook: no auth, pi's own", await handlers.session_before_compact({ preparation: prep(big) }, ctx(false)), undefined);
	const off = await load({ LETS_CODE_COMPACTION_FIT: "0" });
	const h2 = {};
	off.default({ on: (ev, h) => { h2[ev] = h; } });
	check("LETS_CODE_COMPACTION_FIT=0: no hook", Object.keys(h2), []);
	delete process.env.LETS_CODE_COMPACTION_FIT;
}

rmSync(work, { recursive: true, force: true });
console.log(`${n - fail}/${n} passed`);
process.exit(fail ? 1 : 0);
