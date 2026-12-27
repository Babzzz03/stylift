// AI edits through the REAL extension: Studio's AI tab, StyleLift's own server (web/server.mjs) and a stand-in for the
// AI service. Turn it on, pick a section, ask; the changes land on every artboard (styled words kept, hidden copies
// and icon shapes too), what the reply wasn't allowed to change isn't, text it made hard to read is fixed, credits go
// down, and the AI card's Undo and Redo (and ⌘Z) work. A failure costs nothing. Run `npm run build` first.
//   node scripts/verify-ai-studio.mjs
// The Chrome profile is one folder in the system's temp folder, used again by every run.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const CHROME = process.env.CHROME || globSync(join(homedir(), ".cache/puppeteer/chrome/*/chrome-mac-*/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing")).sort().pop();
const DIST = join(process.cwd(), process.env.SL_DIST || "dist");
if (!CHROME || !existsSync(CHROME)) { console.error("No Chrome for Testing found (set CHROME=/path/to/binary)."); process.exit(1); }
if (!existsSync(join(DIST, "manifest.json"))) { console.error("dist/ missing: run npm run build"); process.exit(1); }

// A build that names a real server (VITE_STYLELIFT_API from .env.local) would send this test's accounts and edits there,
// not to the local server below: refuse it. Build a test copy instead: npm run build:test, then SL_DIST=dist-test.
{
  const baked = globSync(join(DIST, "assets", "*.js")).map((f) => readFileSync(f, "utf8").match(/"(https:\/\/[^"]+)"\.trim\(\)\.replace\(/)?.[1]).find(Boolean);
  if (baked) { console.error(`This build sends AI and review requests to ${baked}, not to the test's own server. Run npm run build:test, then SL_DIST=dist-test node ${process.argv[1].split("/").slice(-2).join("/")}`); process.exit(1); }
}
let passed = 0; const failures = [];
const ok = (c, l) => { if (c) { passed++; console.log(`  ✓ ${l}`); } else { failures.push(l); console.log(`  ✗ ${l}`); } };
const children = [];
const quit = (code) => { for (const c of children) { try { c.kill("SIGKILL"); } catch {} } process.exit(code); };
process.on("exit", () => { for (const c of children) { try { c.kill("SIGKILL"); } catch {} } }); // a crash in a check closes what it started too
setTimeout(() => { console.log("  ✗ timed out"); quit(2); }, 240000).unref();

// ── the stand-in AI service: darkens the section and leaves its text dark (for the readability fix to catch) ──
const asked = [];
const ai = createServer(async (req, res) => {
  const parts = [];
  for await (const c of req) parts.push(c);
  const body = JSON.parse(Buffer.concat(parts).toString("utf8"));
  const sent = JSON.parse(body.messages[1].content);
  asked.push(sent);
  if (/broke/.test(sent.instruction)) { res.writeHead(402); return res.end("{}"); }
  const of = (tag) => sent.part.items.find((i) => i.tag === tag)?.id;
  const changes = [
    { id: of("section"), css: { "background-color": "#0f172a", "background-image": "url(https://evil.example/x.png)", position: "fixed" } },
    { id: of("h1"), text: "Care like <1>a friend</1>." },
    { id: of("p"), text: "Book a visit in two minutes, any day of the week." },
    { id: of("svg"), css: { fill: "#d7f36b" } },
  ];
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ note: "Made the section dark and wrote it for a clinic.", changes }) }, finish_reason: "stop" }], usage: { prompt_tokens: 900, completion_tokens: 150 } }));
});
await new Promise((r) => ai.listen(0, "127.0.0.1", r));
const sitePort = 8600 + Math.floor(Math.random() * 90);
const OUTBOX = join(mkdtempSync(join(tmpdir(), "sl-ai-outbox-")), "outbox.jsonl"); // sign-in emails land here, never sent
const site = spawn(process.execPath, ["web/server.mjs", "--port", String(sitePort)], { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, MONGODB_URI: "", PAYSTACK_TEST_SECRET_KEY: "", PAYSTACK_LIVE_SECRET_KEY: "", RESEND_API_KEY: "", RENDER: "", STYLELIFT_AUTH_OUTBOX: OUTBOX, DEEPSEEK_API_KEY: "sk-test", STYLELIFT_AI_URL: `http://127.0.0.1:${ai.address().port}/v1`, STYLELIFT_DATA_DIR: mkdtempSync(join(tmpdir(), "sl-ai-data-")) } });
children.push(site);
const server = `http://127.0.0.1:${sitePort}`;
for (let i = 0; i < 60; i++) { try { await fetch(server + "/"); break; } catch { await sleep(150); } }

// ── Chrome with the extension ──
const PROFILE = join(tmpdir(), "sl-chrome-ai-studio");
mkdirSync(PROFILE, { recursive: true });
const port = 9420 + Math.floor(Math.random() * 40);
const chrome = spawn(CHROME, [`--remote-debugging-port=${port}`, `--user-data-dir=${PROFILE}`, `--load-extension=${DIST}`, `--disable-extensions-except=${DIST}`, "--no-first-run", "--no-default-browser-check", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--window-size=1500,950", "about:blank"], { stdio: "ignore" });
children.push(chrome);
const getJSON = async (p, m = "GET") => (await fetch(`http://127.0.0.1:${port}${p}`, { method: m })).json();
for (let i = 0; i < 150; i++) { try { await getJSON("/json/version"); break; } catch { await sleep(200); } }
function cdp(url) {
  const ws = new WebSocket(url); let id = 0; const pend = new Map(); const errors = [];
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); }
    if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  });
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expression) => { const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || "eval failed"); return r.result.value; };
  return { ready: new Promise((r) => ws.addEventListener("open", r)), send, ev, errors };
}
let sw = null;
for (let i = 0; i < 75 && !sw; i++) {
  for (const w of (await getJSON("/json/list")).filter((t) => t.type === "service_worker" && t.url.startsWith("chrome-extension://"))) {
    const c = cdp(w.webSocketDebuggerUrl); await c.ready;
    if ((await c.ev("chrome.runtime.getManifest().name").catch(() => "")) === "StyleLift") { sw = c; break; }
  }
  if (!sw) await sleep(200);
}
ok(!!sw, "extension loaded");

// a project to edit, and this run's settings (a profile used before starts over: no account, not turned on)
const PAGE = `<!doctype html><html><head><title>Lumi</title><style>
body{margin:0;font:16px/1.5 Georgia,serif;background:#f4f1ea;color:#1b1b1b}
.hero{padding:64px;background:#ffffff}.hero h1{font-size:52px;margin:0 0 12px;color:#151515}.hero p{color:#5b5b5b;max-width:520px}
.btn{display:inline-flex;gap:8px;align-items:center;padding:12px 20px;border-radius:999px;background:#0f2e24;color:#fff;text-decoration:none}
.phone{display:none}@media (max-width:809px){.desk{display:none}.phone{display:block}}footer{padding:24px}
</style></head><body><section class="hero"><h1>Pay like <em>a local</em>.</h1>
<p class="desk">Spend in 150 currencies at the real exchange rate.</p><p class="phone">Spend in 150 currencies at the real exchange rate.</p>
<a class="btn" href="#go">Get your card <svg width="14" height="14" viewBox="0 0 14 14"><path fill="#ffffff" d="M2 7h10"/><path fill="#ffffff" d="M8 3l4 4-4 4"/></svg></a>
</section><footer>Footer text</footer></body></html>`;
await sw.ev(`chrome.storage.local.set({ aiServer: ${JSON.stringify(server)}, aiConsent: false, aiAccount: {} })`);
await sw.ev(`chrome.tabs.create({ url: chrome.runtime.getURL("src/studio/index.html") })`);
let tab = null;
for (let i = 0; i < 50 && !tab; i++) { tab = (await getJSON("/json/list")).find((t) => t.type === "page" && t.url.includes("/src/studio/index.html")); if (!tab) await sleep(200); }
const st = cdp(tab.webSocketDebuggerUrl); await st.ready;
await st.send("Runtime.enable");
await sleep(1200);
await st.ev(`new Promise((done, fail) => { const r = indexedDB.open("stylelift-studio", 3); r.onupgradeneeded = () => { for (const s of ["projects", "pages", "scenes"]) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: s === "pages" ? "key" : "id" }); }; r.onsuccess = () => { const t = r.result.transaction("projects", "readwrite"); t.objectStore("projects").put({ id: "ai-test", url: "https://lumi.example/", title: "Lumi (AI test)", html: ${JSON.stringify(PAGE)}, edits: {}, createdAt: Date.now(), updatedAt: Date.now() }); t.oncomplete = () => done(true); t.onerror = () => fail(t.error); }; r.onerror = () => fail(r.error); })`);
await st.ev(`(location.href = location.pathname + "?id=ai-test", true)`);
await sleep(1500);
const ready = `(() => { const s = window.__studio && window.__studio.S; return !!s && s.frames.size === 3 && [...s.frames.values()].every((f) => f.contentDocument && f.contentDocument.querySelector(".hero")); })()`;
for (let i = 0; i < 80 && !(await st.ev(ready).catch(() => false)); i++) await sleep(250);
ok(await st.ev(ready), "Studio opened the project on all three artboards");
const q = (s) => `document.querySelector(${JSON.stringify(s)})`;
const waitFor = async (expr, ms = 15000) => { for (let t = 0; t < ms; t += 200) { if (await st.ev(expr).catch(() => false)) return true; await sleep(200); } return false; };

// ── the tab, turning it on ──
ok(await waitFor(`!${q('#panel-tabs [data-tab="ai"]')}.hidden`), "the AI tab is there (a server to ask is set)");
await st.ev(`(() => { const S = window.__studio.S; window.__studio.select(S.doc.querySelector(".hero").getAttribute("data-sl-id")); ${q('#panel-tabs [data-tab="ai"]')}.click(); return true; })()`);
ok(await waitFor(`!!${q(".ai-intro")} && /DeepSeek/.test(${q(".ai-intro")}.textContent) && /Nothing is sent until you press Ask/.test(${q(".ai-intro")}.textContent)`), "first it says what's sent where, and that nothing goes until you ask");
await st.ev(`[...document.querySelectorAll(".ai-intro button")].find((b) => /Turn on/.test(b.textContent)).click()`);
ok(await waitFor(`/15 credits left/.test(${q(".ai-credits")}?.textContent || "")`), "turned on: a free account with its 15 credits");
ok(await st.ev(`(() => { const m = ${q(".ai-meter")}; return !!m && /Free plan · 15 a month/.test(m.textContent) && /0 used this month/.test(m.textContent) && /More on \\d+ \\w+|More on \\w+ \\d+/.test(m.textContent) && ${q(".ai-meter-bar i")}.style.width === "100%"; })()`), "the credits card: what's left, what's used, the plan's monthly credits and when more come");
ok(await st.ev(`/hero|section/i.test(${q(".ai-chip")}.textContent) && /1 credit/.test(${q(".ai-go")}.textContent) && document.querySelectorAll(".ai-idea").length === 3`), "it shows what's picked, the price (1 credit) and ideas");

// ── asking ──
await st.ev(`(() => { const ta = ${q(".ai-box textarea")}; ta.value = "Make this section darker and rewrite it for a dental clinic"; ta.dispatchEvent(new Event("input")); ${q(".ai-go")}.click(); return true; })()`);
ok(await waitFor(`!!${q(".ai-entry")}`, 20000), "the answer comes back as a card");
const sent = asked.at(-1);
ok(sent && sent.part.items[0].tag === "section" && sent.part.items.some((i) => i.text === "Pay like <1>a local</1>.") && !sent.part.items.some((i) => i.tag === "footer") && sent.screen === "Desktop, 1440 px wide", "only the picked part was sent, with its styled words marked and the screen it's seen on");
ok(sent.part.items.filter((i) => i.tag === "p").length === 1 && sent.part.items.find((i) => i.tag === "svg")?.css?.fill === "#ffffff", "the copy hidden on this screen wasn't sent; the icon came with its shapes' colour");
const look = await st.ev(`(() => {
  const S = window.__studio.S, id = (s) => S.doc.querySelector(s).getAttribute("data-sl-id");
  const per = [...S.frames].map(([k, f]) => { const d = f.contentDocument, w = d.defaultView; return { k, bg: w.getComputedStyle(d.querySelector(".hero")).backgroundColor, bgi: w.getComputedStyle(d.querySelector(".hero")).backgroundImage, pos: w.getComputedStyle(d.querySelector(".hero")).position, h1: d.querySelector("h1").innerHTML.replace(/ data-sl-[a-z]+(="[^"]*")?/g, ""), desk: d.querySelector(".desk").textContent, phone: d.querySelector(".phone").textContent, fill: w.getComputedStyle(d.querySelector(".btn path")).fill }; });
  return { per, canon: S.doc.querySelector("h1").innerHTML.replace(/ data-sl-id="[^"]*"/g, ""), em: S.doc.querySelector("h1 em") && S.doc.querySelector("h1 em").getAttribute("data-sl-id"), edits: S.edits[id(".hero")]?.base || {} };
})()`);
ok(look.per.every((p) => p.bg === "rgb(15, 23, 42)") && look.edits.backgroundColor === "#0f172a", "the section is dark on every artboard (one edit, on Desktop)");
ok(look.per.every((p) => p.bgi === "none" && p.pos !== "fixed") && !look.edits.backgroundImage && !look.edits.position, "what a reply may not change (a picture from elsewhere, positioning) wasn't changed");
ok(look.canon === "Care like <em>a friend</em>." && look.per.every((p) => p.h1 === "Care like <em>a friend</em>.") && !!look.em, "new words everywhere, and the styled words keep their element");
ok(look.per.every((p) => p.desk.startsWith("Book a visit") && p.phone.startsWith("Book a visit")), "the copy shown only on phones got the same new words");
ok(look.per.every((p) => p.fill === "rgb(215, 243, 107)"), "the icon's shapes took its new colour");
const read = await st.ev(`(() => {
  const d = window.__studio.S.frames.get("base").contentDocument, w = d.defaultView;
  const lum = (c) => { const [r, g, b] = c.match(/\\d+(\\.\\d+)?/g).slice(0, 3).map(Number).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const bg = w.getComputedStyle(d.querySelector(".hero")).backgroundColor;
  return { h1: ratio(w.getComputedStyle(d.querySelector("h1")).color, bg), p: ratio(w.getComputedStyle(d.querySelector(".desk")).color, bg) };
})()`);
ok(read.h1 >= 7 && read.p >= 4.5, `text the dark background made hard to read was made readable: the heading, far off, took the page's own light colour (${read.h1.toFixed(1)}:1), the text a step lighter (${read.p.toFixed(1)}:1)`);
const cardText = await st.ev(`${q(".ai-entry")}.textContent`);
ok(/Made the section dark/.test(cardText) && /made easier to read/.test(cardText) && /dental clinic/.test(cardText) && !!(await st.ev(`!!${q(".ai-entry .ai-badge")}`)) && /made by AI/i.test(await st.ev(`${q(".ai-foot")}.textContent`)), "the card shows what was asked, the AI's note and what changed, marked as made by AI");
ok(/14 credits left/.test(await st.ev(`${q(".ai-credits")}.textContent`)) && /1 used this month/.test(await st.ev(`${q(".ai-meter")}.textContent`)), "it used 1 credit, and the card counts it");
if (process.env.AI_SHOT) { // a picture of Studio with the answer in (AI_SHOT=path.png)
  const { writeFileSync } = await import("node:fs");
  writeFileSync(process.env.AI_SHOT, Buffer.from((await st.send("Page.captureScreenshot", { format: "png" })).data, "base64"));
}

// ── undo and redo ──
const state = () => st.ev(`(() => { const S = window.__studio.S, f = S.frames.get("phone").contentDocument; return { bg: f.defaultView.getComputedStyle(f.querySelector(".hero")).backgroundColor, h1: f.querySelector("h1").textContent }; })()`);
await st.ev(`[...document.querySelectorAll(".ai-entry .ai-acts button")].find((b) => /Undo/.test(b.textContent)).click()`);
await sleep(300);
let s = await state();
ok(s.bg === "rgb(255, 255, 255)" && s.h1 === "Pay like a local." && /Redo/.test(await st.ev(`${q(".ai-entry .ai-acts button")}.textContent`)), "the card's Undo puts the section back as it was");
await st.ev(`${q(".ai-entry .ai-acts button")}.click()`);
await sleep(300);
s = await state();
ok(s.bg === "rgb(15, 23, 42)" && s.h1 === "Care like a friend.", "and Redo brings the AI's changes back");
await st.ev(`(window.__studio.undo(), true)`);
await sleep(300);
s = await state();
ok(s.bg === "rgb(255, 255, 255)" && s.h1 === "Pay like a local.", "⌘Z undoes it too (one step for the whole AI edit)");
await st.ev(`(window.__studio.redo(), true)`);
await sleep(300);
const html = await st.ev(`window.__studio.exportHtml(window.__studio.S.doc, window.__studio.S.edits)`);
ok(/Care like <em[^>]*>a friend<\/em>\./.test(html) && /#0f172a/.test(html) && !/evil\.example/.test(html), "the exports carry the AI's changes (and nothing it wasn't allowed)");

// ── a failure costs nothing; ⌘K opens the tab ──
await st.ev(`(() => { const ta = ${q(".ai-box textarea")}; ta.value = "Make it broke"; ta.dispatchEvent(new Event("input")); ${q(".ai-go")}.click(); return true; })()`);
const failed = await waitFor(`/No credits were used/.test(${q(".ai-note.bad")}?.textContent || "")`);
ok(failed, "when the AI service fails it says so, and no credits were used" + (failed ? "" : ` (the tab shows: ${JSON.stringify(await st.ev(`({ text: ${q(".ai")}?.textContent.slice(0, 400), go: ${q(".ai-go")}?.outerHTML, sel: window.__studio.S.sel, tab: document.querySelector("#panel-tabs .on")?.dataset.tab })`))})`));
ok(/14 credits left/.test(await st.ev(`${q(".ai-credits")}.textContent`)), "the credits are as they were");
await st.ev(`(window.__studio.setPanelTab("design"), document.activeElement && document.activeElement.blur(), true)`);
for (const type of ["rawKeyDown", "keyUp"]) await st.send("Input.dispatchKeyEvent", { type, key: "k", code: "KeyK", windowsVirtualKeyCode: 75, modifiers: 4 });
ok(await waitFor(`!!${q(".ai")} && document.activeElement === ${q(".ai-box textarea")}`, 3000), "⌘K opens the AI tab, ready to type");
// ── signing in, in Studio: the email code; the account (and its credits) comes along ──
await st.ev(`(window.__studio.setPanelTab("ai"), true)`);
ok(await waitFor(`/Sign in to keep your plan/.test(${q(".ai-acct")}?.textContent || "")`), "the AI tab offers sign-in");
await st.ev(`[...document.querySelectorAll(".ai-acct button")].find((b) => /Sign in/.test(b.textContent)).click()`);
await waitFor(`!!${q(".ai-signin input")}`);
await st.ev(`(() => { ${q(".ai-signin input")}.value = "studio-user@example.com"; ${q(".ai-signin")}.requestSubmit(); return true; })()`);
ok(await waitFor(`/We sent a 6-digit code/.test(${q(".ai-signin")}?.textContent || "")`), "it emails a 6-digit code");
const mailed = existsSync(OUTBOX) ? JSON.parse(readFileSync(OUTBOX, "utf8").trim().split("\n").at(-1)).code : "";
ok(await st.ev(`document.querySelectorAll(".ai-signin .ai-code-box").length === 6`), "the code is six boxes");
ok(await waitFor(`document.activeElement === ${q(".ai-code input")}`, 3000), "ready to type (the field has the focus)");
ok(await st.ev(`/Send a new code in \\d+s/.test(${q(".ai-resend")}?.textContent || "")`), "with a Send a new code link that waits a little first");
await st.ev(`(() => { const i = ${q(".ai-code input")}; i.value = "12"; i.dispatchEvent(new Event("input", { bubbles: true })); ${q(".ai-signin")}.requestSubmit(); return true; })()`);
ok(await st.ev(`/Enter all 6 digits/.test(${q(".ai-signin p.bad")}?.textContent || "") && [...document.querySelectorAll(".ai-code-box")].map((b) => b.textContent).join("") === "12"`), "a short code asks for all 6 digits and keeps what was typed");
if (process.env.SL_SHOTS) {
  const b = await st.ev(`(() => { const r = ${q(".ai-signin")}.getBoundingClientRect(); return { x: r.left - 12, y: r.top - 12, width: r.width + 24, height: r.height + 24 }; })()`);
  const shot = await st.send("Page.captureScreenshot", { format: "png", clip: { ...b, scale: 2 } });
  writeFileSync(join(process.env.SL_SHOTS, "studio-code.png"), Buffer.from(shot.data, "base64"));
}
// a code pasted from the email, with words and a space in it, fills the boxes and signs in without a click
await st.ev(`(() => { const i = ${q(".ai-code input")}; i.focus(); i.value = ""; const dt = new DataTransfer(); dt.setData("text/plain", "Your StyleLift code is ${mailed.slice(0, 3)} ${mailed.slice(3)}"); i.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true })); return true; })()`);
ok(await waitFor(`/Signed in as studio-user@example.com/.test(${q(".ai-acct")}?.textContent || "")`), "the code signs in");
ok(/14 credits left/.test(await st.ev(`${q(".ai-credits")}.textContent`)), "the same account: its credits came along");
ok(!st.errors.length, st.errors.length ? "no script errors: " + st.errors.join("; ").slice(0, 300) : "no script errors");

console.log(`\n${passed} passed, ${failures.length} failed`);
quit(failures.length ? 1 : 0);
