#!/usr/bin/env node
// Unit test for the about extension that lets-code writes
// (~/.pi/agent/extensions/lets-code/about.ts): which prompts ask about
// lets-code or the assistant itself and which do not, what goes to the model
// and when, the commands, the switch, and that every feature module has its
// line in the script's feature table. Needs Node >= 22.6.
//
//   tests/about.test.mjs [path/to/lets-code/about.ts]
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const extPath = process.argv[2] ?? join(homedir(), ".pi/agent/extensions/lets-code/about.ts");
const script = join(dirname(fileURLToPath(import.meta.url)), "..", "lets-code");
const work = mkdtempSync(join(tmpdir(), "about-test-"));
const src = readFileSync(extPath, "utf8").replace(/^import type .*$/m, "");
let fail = 0;
const t = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) { fail = 1; console.log(`FAIL ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); } else console.log(`ok    ${name}`); };

const TERMS = ["agent guard", "grounding guard", "git guard", "/git-guard", "memory guard", "/memguard", "/mode", "/plan", "/experts", "core memory", "/memories", "/sessions", "claude code adapter", "disposable thinking", "/disposable-thinking", "session tag", "/metrics", "/sandbox", "/about"];
const A = { facts: "FACTS lets-code dev", news: "NEWS main-aaaaaaa -> main-bbbbbbb", terms: TERMS };
let loads = 0;
async function load(about, env = {}) {
	for (const k of ["LETS_CODE_ABOUT_FACTS", "LETS_CODE_ABOUT_ON", "LETS_CODE_ABOUT_LOG", "LETS_CODE_SUBAGENT_DEPTH"]) delete process.env[k];
	if (about !== undefined) process.env.LETS_CODE_ABOUT_FACTS = typeof about === "string" ? about : JSON.stringify(about);
	Object.assign(process.env, env);
	const f = join(work, `about-${loads++}.ts`); writeFileSync(f, src);
	const mod = await import(pathToFileURL(f).href);
	const handlers = {}, commands = {};
	mod.default({ on(ev, h) { handlers[ev] = h; }, registerCommand(n, c) { commands[n] = c; } });
	const prompt = async (p) => (await handlers.before_agent_start?.({ prompt: p, systemPromptOptions: { sections: {} } }))?.message;
	const run = async (name, args, hasUI = true) => { const out = []; const log = console.log; console.log = (m) => out.push(m); try { await commands[name].handler(args, { hasUI, ui: { notify: (m) => out.push(m) } }); } finally { console.log = log; } return out; };
	return { mod, handlers, commands, prompt, run };
}

try {
	let x = await load(undefined);
	t("outside lets-code: nothing registered", [Object.keys(x.handlers), Object.keys(x.commands)], [[], []]);
	x = await load("not json");
	t("bad value: nothing registered", [Object.keys(x.handlers), Object.keys(x.commands)], [[], []]);
	x = await load(A, { LETS_CODE_ABOUT_ON: "1", LETS_CODE_SUBAGENT_DEPTH: "1" });
	t("a subagent: nothing registered", [Object.keys(x.handlers), Object.keys(x.commands)], [[], []]);

	x = await load(A, { LETS_CODE_ABOUT_ON: "1" });
	const about = (p) => x.mod.asksAbout(p, TERMS), news = (p) => x.mod.asksWhatsNew(p);

	// ---- about lets-code or the assistant itself
	for (const p of [
		"Introduce yourself and what you can do here.", "introduce yourself", "who are you?", "What are you?", "what exactly are you", "tell me about yourself",
		"what can you do?", "What can you do here", "hey, what else can you do", "what are you capable of", "what are your capabilities?", "which features do you have",
		"what guards are on?", "which extensions are enabled in this session?", "list your slash commands", "show me your features", "what version are you",
		"what is lets-code?", "What's lets-code", "what does lets-code do", "what can lets code do for me", "tell me about lets-code", "explain lets-code to me",
		"describe lets-code and its features", "what are lets-code's features?", "which commands does lets-code have", "list the guards of lets-code", "what version of lets-code is this?",
		"does lets-code have a sandbox?", "can lets-code support subagents",
		"how do I use the git guard?", "how do I turn on the git guard", "how can I turn the memory guard off?", "how to enable disposable thinking", "what does /git-guard do?",
		"what is core memory?", "what's the session tag", "how do I use experts in lets-code", "how do I enable the sandbox in lets-code?", "what is /memories for?",
		"who are you and what’s lets-code?", "is lets-code just a launcher?", "is lets code just a launcher", "so is lets-code only a wrapper around pi?", "does lets-code change how pi works?", "can lets-code run a whole ticket by itself?",
	]) t(`about: "${p}"`, about(p), true);
	for (const p of [
		"what can this function do", "what can you do about the failing test in parser.py?", "what can you do to speed this up", "what can you do with this data frame",
		"introduce a helper for the date parsing", "introduce yourself to the codebase by reading the README", "what are you doing?", "what are you working on right now",
		"what are your thoughts on this design", "which commands are available in this Makefile?", "what features are available in Python 3.13", "which guards are on the route handlers",
		"list the features of the billing module", "show me the commands in package.json", "what version are we on in package.json", "what version of node is this",
		"how do I use the sandbox", "how do I enable sessions in express", "how do I use subagents here", "how do I turn on the feature flag", "how do I use git rebase",
		"what is a session tag in the HTML sense of the word, and how do forms use it across a long page with many inputs? please write a full tutorial with examples that I can read later, at least a few pages, covering cookies, storage and the rest of what a web developer needs to know about keeping state between requests, with code for each part and a summary at the end",
		"fix the banner function in the lets-code script", "what does lets-code's banner function do", "add a test for lets-code's commands", "what does the lets-code script do at line 300",
		"refactor lets-code/tests/run.sh", "lets code this up", "ok lets code it", "what is the git guard test doing", "explain:\n```\nwho are you\n```", "rename `what can you do` in the fixture",
		"write a function that says who is the owner", "what are the capabilities of this API", "describe the experts table schema", "fix the failing test in parser.py",
		"is lets-code's banner function tested?", "does the lets-code script handle Windows paths at line 300?", "is lets-code installed here?", "is lets-code up to date?", "is the launcher broken?", "is this just a launcher script?",
		"what does lets-code.test.mjs check", "tell me about the repo", "explain the code", "what is memory", "what does /usr/bin/env do", "how do I use the mode flag of chmod",
	]) t(`not about: "${p.replace(/\n/g, " ").slice(0, 70)}"`, about(p), false);

	// ---- what an update brought
	for (const p of [
		"What is new in this version of lets-code?", "what's new in lets-code", "what's new?", "So, what is new", "what changed in lets-code?", "what has changed in the new version?",
		"what's new in this version", "what did the update bring?", "what did the last update change", "what's new since the last update?", "what is different in the latest release?",
		"show me the changelog of lets-code", "lets-code changelog", "release notes for lets-code please", "what's new with you?", "what was added in the latest update?",
		"lets-code: what changed", "what’s new in lets code",
	]) t(`new: "${p}"`, news(p), true);
	for (const p of [
		"what's new in Python 3.13", "what's new in this branch compared to main?", "what changed in this version of the API", "what changed in parser.py", "what is new in the latest release of numpy",
		"what did the last commit change", "what's new in the diff", "what changed since the last deploy", "summarize what changed in this PR", "add a changelog entry", "write release notes for v2",
		"what changed in the lets-code script's parser", "update the lets-code changelog file", "update the lets-code changelog", "now add what changed to the lets-code changelog", "what's new in React 19 and should we upgrade", "what is the new version of node", "what changed in lets-code/tests since yesterday",
		"create a new file", "what's the new endpoint for", "what did the update query return", "explain:\n```\nwhat's new\n```", "fix the failing test in parser.py",
	]) t(`not new: "${p.replace(/\n/g, " ")}"`, news(p), false);

	t("a question about what is new is not also one about the features", about("What is new in this version of lets-code?"), false);
	t("the version asked for by name", [about("what's lets-code's version?"), about("which version of lets code am I on")], [true, true]);

	// ---- what goes to the model, and when
	t("plain prompt: nothing", await x.prompt("fix the failing test in parser.py"), undefined);
	let m = await x.prompt("who are you?");
	t("asked: one hidden message", [m?.customType, m?.display], ["lets-code-about", false]);
	t("  with the lead and the facts", m?.content === `[lets-code] ${x.mod.LEAD.facts}\n${A.facts}`, true);
	t("  not the news", m?.content.includes(A.news), false);
	t("asked again: already in context", await x.prompt("what can you do?"), undefined);
	m = await x.prompt("what's new in lets-code?");
	t("news asked: the news, with its lead", m?.content === `[lets-code] ${x.mod.LEAD.news}\n${A.news}`, true);
	t("news asked again: nothing", await x.prompt("what's new?"), undefined);
	await x.handlers.session_compact?.();
	m = await x.prompt("introduce yourself and tell me what's new in lets-code");
	t("after a compaction, both asked: both given", [m?.content.includes(A.facts), m?.content.includes(A.news)], [true, true]);
	t("the lead says not to guess", /rather than guessing/.test(x.mod.LEAD.news) && /say so when something is not in them/.test(x.mod.LEAD.facts), true);

	// ---- the commands, no model involved
	t("/about: the facts", await x.run("about", ""), [A.facts]);
	t("/about new: the news", await x.run("about", "new"), [A.news]);
	t("/whats-new: the news", await x.run("whats-new", ""), [A.news]);
	t("/about nonsense: usage", await x.run("about", "nonsense"), ["usage: /about [new]"]);
	t("without a UI: printed", await x.run("about", "", false), [A.facts]);
	t("/about completes new", x.commands.about.getArgumentCompletions("n").map((c) => c.value), ["new"]);

	// ---- the debug log: what was asked and given, never the words
	const log = join(work, "about.log");
	x = await load(A, { LETS_CODE_ABOUT_ON: "1", LETS_CODE_ABOUT_LOG: log });
	await x.prompt("fix the secret thing"); await x.prompt("who are you?"); await x.prompt("who are you?");
	const lines = readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l));
	t("log: one line per prompt", lines.map((l) => [l.asked, l.injected]), [[[], []], [["facts"], ["facts"]], [["facts"], []]]);
	t("log: no prompt text", readFileSync(log, "utf8").includes("secret"), false);

	// ---- the switch: ABOUT=false leaves the commands and never reads a prompt
	x = await load(A);
	t("off: commands only", [Object.keys(x.commands).sort(), Object.keys(x.handlers)], [["about", "whats-new"], []]);
	t("off: /about still answers", await x.run("about", ""), [A.facts]);

	// ---- every feature module has its line in the script's table
	const index = join(dirname(extPath), "index.ts");
	if (existsSync(index) && existsSync(script)) {
		const features = JSON.parse(readFileSync(index, "utf8").match(/export const FEATURES = (\[[^\]]*\]);/)[1]);
		const table = readFileSync(script, "utf8").match(/\nabout_table\(\) \{\n    cat <<'TABLE'\n([\s\S]*?)\nTABLE\n/)[1].split("\n").map((l) => l.split("|"));
		t("the table: five fields in every line", table.filter((r) => r.length !== 5).map((r) => r[0]), []);
		t("the table: every feature module has a line", features.filter((f) => !table.some((r) => r[0] === f)), []);
		t("the table: no line twice", table.map((r) => r[0]).filter((k, i, a) => a.indexOf(k) !== i), []);
		t("the table: a known group in every line", table.filter((r) => !["guard", "feature", "cli", "internal", "workflow", "mode", "hook", "pi", "custom"].includes(r[1])).map((r) => r[0]), []);
		t("the table: a listed line says what it does and how to use it", table.filter((r) => r[1] !== "internal" && !(r[2] && r[3] && r[4])).map((r) => r[0]), []);
		t("the table: a line that is no module is a cli line", table.filter((r) => !features.includes(r[0]) && !["cli", "workflow", "mode", "hook", "pi", "custom"].includes(r[1])).map((r) => r[0]), []);
	} else console.log(`skip  the feature table (no ${index} or ${script})`);
} finally {
	rmSync(work, { recursive: true, force: true });
}
process.exit(fail);
