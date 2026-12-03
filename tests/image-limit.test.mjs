#!/usr/bin/env node
// Unit test for the image limit extension that lets-code writes
// (~/.pi/agent/extensions/lets-code/image-limit.ts). Needs Node >= 22.6.
//
//   tests/image-limit.test.mjs [path/to/lets-code/image-limit.ts]
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const extPath = process.argv[2] ?? join(homedir(), ".pi/agent/extensions/lets-code/image-limit.ts");
const work = mkdtempSync(join(tmpdir(), "image-limit-test-"));
const src = readFileSync(extPath, "utf8").replace(/^import type .*$/m, "");
let fail = 0, n = 0;
function check(name, got, want) {
	n++;
	if (JSON.stringify(got) !== JSON.stringify(want)) { fail++; console.log(`FAIL ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
}
let loads = 0;
async function load(env = {}) {
	delete process.env.LETS_CODE_MAX_IMAGES;
	Object.assign(process.env, env);
	const f = join(work, `il-${loads++}.ts`);
	writeFileSync(f, src);
	const mod = await import(pathToFileURL(f).href);
	const handlers = {};
	mod.default({ on: (ev, h) => { handlers[ev] = h; } });
	return { mod, handlers };
}
const img = (id) => ({ type: "image", data: id, mimeType: "image/jpeg" });
const txt = (t) => ({ type: "text", text: t });
const kinds = (ms) => ms.flatMap((m) => m.content.map((c) => (c.type === "image" ? c.data : c.text.startsWith("[image left out") ? "note" : c.text)));
// a session that read three frames, then asked "what happened"
const session = [
	{ role: "user", content: [txt("read s0101.jpg")] },
	{ role: "toolResult", content: [txt("Read image file"), img("s0101")] },
	{ role: "toolResult", content: [txt("Read image file"), img("s0102")] },
	{ role: "user", content: [txt("compare"), img("s0103")] },
	{ role: "user", content: [txt("what happened")] },
];

const { mod, handlers } = await load({ LETS_CODE_MAX_IMAGES: "1" });
check("limit 1: only the newest image is sent", kinds(mod.keepNewestImages(session, 1).messages), ["read s0101.jpg", "Read image file", "note", "Read image file", "note", "compare", "s0103", "what happened"]);
check("limit 2: the newest two", kinds(mod.keepNewestImages(session, 2).messages), ["read s0101.jpg", "Read image file", "note", "Read image file", "s0102", "compare", "s0103", "what happened"]);
check("limit 1: says how many were left out", mod.keepNewestImages(session, 1).dropped, 2);
check("within the limit: unchanged", mod.keepNewestImages(session, 3), null);
check("no limit: unchanged", mod.keepNewestImages(session, 0), null);
check("the session's own messages are not changed", kinds(session), ["read s0101.jpg", "Read image file", "s0101", "Read image file", "s0102", "compare", "s0103", "what happened"]);
const r = await handlers.context({ messages: session });
check("context hook: the request carries one image", r.messages.flatMap((m) => m.content).filter((c) => c.type === "image").length, 1);
check("limit from vLLM's refusal", [mod.limitFromError('400: {"message":"At most 1 image(s) may be provided in one prompt. (parameter=image)"}'), mod.limitFromError("401 unauthorized")], [1, 0]);
check("limitOf", [mod.limitOf("4"), mod.limitOf(""), mod.limitOf("0"), mod.limitOf("x")], [4, 0, 0, 0]);
{
	// no limit known at launch: the refusal sets it, and the next request fits
	const h = await load({});
	check("unknown limit: nothing changed", await h.handlers.context({ messages: session }), undefined);
	const said = [];
	await h.handlers.turn_end({ message: { stopReason: "error", errorMessage: '400: {"message":"At most 1 image(s) may be provided in one prompt. (parameter=image)"}' } }, { hasUI: true, ui: { notify: (m) => said.push(m) } });
	check("learnt: the person is told", /at most 1 image per request/.test(said[0] ?? ""), true);
	check("learnt: children inherit it", process.env.LETS_CODE_MAX_IMAGES, "1");
	const r2 = await h.handlers.context({ messages: session });
	check("learnt: the next request carries one image", r2.messages.flatMap((m) => m.content).filter((c) => c.type === "image").length, 1);
	await h.handlers.agent_end({ messages: [{ errorMessage: "At most 3 image(s) may be provided" }] }, {});
	check("agent_end: a new limit replaces it", process.env.LETS_CODE_MAX_IMAGES, "3");
}
delete process.env.LETS_CODE_MAX_IMAGES;
rmSync(work, { recursive: true, force: true });
console.log(`${n - fail}/${n} passed`);
process.exit(fail ? 1 : 0);
