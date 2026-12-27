// Review links through the REAL extension and StyleLift's own server (web/server.mjs): a free account is shown the
// plans; upgraded (with the admin key, as a payment would), it shares the open page from Studio's Review tab, open the link as a client would, click the heading inside the shared page and comment; the
// comment shows in Studio and selects its layer; mark it done; send a new version (the comment stays); stop sharing
// (the link stops working). Run `npm run build` first.
//   node scripts/verify-review-studio.mjs
// The Chrome profile is one folder in the system's temp folder, used again by every run.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, globSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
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
setTimeout(() => { console.log("  ✗ timed out"); quit(2); }, 240000).unref();

// the original site's picture (Studio packs it into the shared page, so the review never asks the site for it)
let picHits = 0;
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const origin = createServer((req, res) => { picHits++; res.writeHead(200, { "content-type": "image/png", "access-control-allow-origin": "*" }); res.end(png); });
await new Promise((r) => origin.listen(0, "127.0.0.1", r));
const PIC = `http://127.0.0.1:${origin.address().port}/pic.png`;

const ADMIN = "admin-key-for-tests-0123456789";
const sitePort = 8300 + Math.floor(Math.random() * 90);
const site = spawn(process.execPath, ["web/server.mjs", "--port", String(sitePort)], { stdio: "ignore", env: { ...process.env, MONGODB_URI: "", PAYSTACK_TEST_SECRET_KEY: "", PAYSTACK_LIVE_SECRET_KEY: "", DEEPSEEK_API_KEY: "", STYLELIFT_ADMIN_KEY: ADMIN, STYLELIFT_DATA_DIR: mkdtempSync(join(tmpdir(), "sl-review-data-")) } });
children.push(site);
const server = `http://127.0.0.1:${sitePort}`;
for (let i = 0; i < 60; i++) { try { await fetch(server + "/"); break; } catch { await sleep(150); } }

const PROFILE = join(tmpdir(), "sl-chrome-review-studio");
mkdirSync(PROFILE, { recursive: true });
const port = 9460 + Math.floor(Math.random() * 40);
const chrome = spawn(CHROME, [`--remote-debugging-port=${port}`, `--user-data-dir=${PROFILE}`, `--load-extension=${DIST}`, `--disable-extensions-except=${DIST}`, "--no-first-run", "--no-default-browser-check", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--window-size=1500,950", "about:blank"], { stdio: "ignore" });
children.push(chrome);
const getJSON = async (p, m = "GET") => (await fetch(`http://127.0.0.1:${port}${p}`, { method: m })).json();
for (let i = 0; i < 150; i++) { try { await getJSON("/json/version"); break; } catch { await sleep(200); } }
function cdp(url) {
  const ws = new WebSocket(url); let id = 0; const pend = new Map(); const errors = []; const on = [];
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); }
    if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    for (const f of on) f(m);
  });
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) })); });
  const ev = async (expression, sessionId) => { const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || "eval failed"); return r.result.value; };
  return { ready: new Promise((r) => ws.addEventListener("open", r)), send, ev, errors, on };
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

const PAGE = `<!doctype html><html><head><title>Lumi</title><style>body{margin:0;font:16px/1.5 Georgia,serif}.hero{padding:64px;background:#f4f1ea}.hero h1{font-size:52px;margin:0}</style></head><body>
<section class="hero"><h1>Pay like <em>a local</em>.</h1><p>Spend in 150 currencies.</p><img src="${PIC}" width="40" height="40" alt="Lumi card"></section><footer>Footer text</footer></body></html>`;
await sw.ev(`chrome.storage.local.set({ aiServer: ${JSON.stringify(server)}, aiAccount: {} })`);
await sw.ev(`chrome.tabs.create({ url: chrome.runtime.getURL("src/studio/index.html") })`);
let tab = null;
for (let i = 0; i < 50 && !tab; i++) { tab = (await getJSON("/json/list")).find((t) => t.type === "page" && t.url.includes("/src/studio/index.html")); if (!tab) await sleep(200); }
const st = cdp(tab.webSocketDebuggerUrl); await st.ready;
await st.send("Runtime.enable");
await sleep(1200);
await st.ev(`new Promise((done, fail) => { const r = indexedDB.open("stylelift-studio", 3); r.onupgradeneeded = () => { for (const s of ["projects", "pages", "scenes"]) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: s === "pages" ? "key" : "id" }); }; r.onsuccess = () => { const t = r.result.transaction("projects", "readwrite"); t.objectStore("projects").put({ id: "review-test", url: "https://lumi.example/", title: "Lumi (review test)", html: ${JSON.stringify(PAGE)}, edits: {}, createdAt: Date.now(), updatedAt: Date.now() }); t.oncomplete = () => done(true); t.onerror = () => fail(t.error); }; r.onerror = () => fail(r.error); })`);
await st.ev(`(location.href = location.pathname + "?id=review-test", true)`);
await sleep(1500);
const q = (s) => `document.querySelector(${JSON.stringify(s)})`;
const waitFor = async (c, expr, ms = 15000) => { for (let t = 0; t < ms; t += 200) { if (await c.ev(expr).catch(() => false)) return true; await sleep(200); } return false; };
ok(await waitFor(st, `(() => { const s = window.__studio && window.__studio.S; return !!s && s.frames.size === 3 && [...s.frames.values()].every((f) => f.contentDocument && f.contentDocument.querySelector(".hero")); })()`, 20000), "Studio opened the project");

// ── share ──
ok(await waitFor(st, `!${q('#panel-tabs [data-tab="review"]')}.hidden`), "the Review tab is there");
await st.ev(`${q('#panel-tabs [data-tab="review"]')}.click()`);
// a free account: the plans, and its code
ok(await waitFor(st, `/Review links come with Pro and Team/.test(${q(".rv-upgrade")}?.textContent || "") && /\\/pricing$/.test(${q(".rv-plans")}.href) && /Your account code: [\\w-]{12}/.test(${q(".rv-upgrade")}.textContent)`), "a free account is shown that review links come with Pro and Team, with the plans and its account code");
const token = await sw.ev(`chrome.storage.local.get("aiAccount").then((s) => s.aiAccount.token)`);
await fetch(`${server}/api/admin/plan`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${ADMIN}` }, body: JSON.stringify({ account: token.split(".")[0], plan: "pro" }) });
await st.ev(`${q(".rv-check")}.click()`);
ok(await waitFor(st, `/Share this page for review/.test(${q(".rv-intro")}?.textContent || "") && /30 days/.test(${q(".rv-intro")}.textContent) && /Anyone with the link/.test(${q(".rv-intro")}.textContent)`), "upgraded to Pro and checked again: it says what sharing means before anything is sent");
const hitsBefore = picHits;
await st.ev(`[...document.querySelectorAll(".rv-intro button")].find((b) => /Create review link/.test(b.textContent)).click()`);
ok(await waitFor(st, `/\\/r\\/[\\w-]{22}$/.test(${q(".rv-url")}?.textContent || "")`, 30000), "a review link is made");
const link = await st.ev(`${q(".rv-url")}.textContent`);
const rid = link.split("/r/")[1];
const ref = await st.ev(`window.__studio.S.project.reviews && window.__studio.S.project.reviews["0"]`);
ok(ref && ref.id === rid && ref.key.length === 32 && ref.server === server, "the link and its key are kept in the project");
const shared = await (await fetch(`${server}/r/${rid}/0`)).text();
ok(/data-sl-id="\d+"/.test(shared) && shared.includes("Pay like <em") && /data:image\/png;base64/.test(shared) && !shared.includes(PIC) && picHits > hitsBefore, "the shared page keeps its layer ids and carries its picture inside it");

// ── a client comments ──
const rv = await getJSON(`/json/new?${encodeURIComponent(link)}`, "PUT");
const cl = cdp(rv.webSocketDebuggerUrl); await cl.ready;
let inner = "";
cl.on.push((m) => { if (m.method === "Target.attachedToTarget" && m.params.targetInfo.type === "iframe") inner = m.params.sessionId; });
await cl.send("Runtime.enable");
await cl.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
await cl.send("Page.reload");
ok(await waitFor(cl, `!!${q(".rv-canvas iframe")} && /Version 1/.test(${q("[data-meta]")}?.textContent || "")`, 15000), "the review page opens for the client");
for (let i = 0; i < 40 && !inner; i++) await sleep(200);
await waitFor(cl, `!!document.querySelector(".rv-canvas iframe").src`, 5000);
await sleep(1500);
await cl.ev(`${q("[data-comment]")}.click()`);
await sleep(300);
const sameProcess = !inner;
const evIn = (expr) => (inner ? cl.ev(expr, inner) : cl.ev(`(() => { throw new Error("no frame session"); })()`));
const at = JSON.parse(await evIn(`(() => { const r = document.querySelector("h1").getBoundingClientRect(); return JSON.stringify({ x: r.left + 30, y: r.top + r.height / 2 }); })()`).catch(() => "{}"));
const box = JSON.parse(await cl.ev(`(() => { const f = document.querySelector(".rv-canvas iframe").getBoundingClientRect(); return JSON.stringify({ x: f.left, y: f.top, k: parseFloat(getComputedStyle(document.querySelector(".rv-scaler")).getPropertyValue("--k")) || 1 }); })()`));
const px = box.x + at.x * box.k, py = box.y + at.y * box.k;
for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await cl.send("Input.dispatchMouseEvent", { type, x: px, y: py, button: type === "mouseMoved" ? "none" : "left", clickCount: type === "mouseMoved" ? 0 : 1 });
ok(!sameProcess && (await waitFor(cl, `!${q("[data-form]")}.hidden && /Pay like a local/.test(${q("[data-on]")}.textContent)`, 5000)), "Comment, then a click on the heading inside the shared page, opens a comment on it");
await cl.ev(`(() => { const f = ${q("[data-form]")}; f.elements.text.value = "Bigger headline on phones, please"; f.elements.name.value = "Ada"; f.requestSubmit(); return true; })()`);
ok(await waitFor(cl, `[...document.querySelectorAll(".rv-item p")].some((p) => /Bigger headline/.test(p.textContent)) && [...document.querySelectorAll(".rv-pin")].some((p) => !p.hidden && p.textContent === "1")`, 8000), "the comment is posted, with its pin on the heading");

// ── back in Studio ──
await st.ev(`${q(".rv-refresh")}.click()`);
ok(await waitFor(st, `[...document.querySelectorAll(".rv .rv-item p")].some((p) => /Bigger headline/.test(p.textContent)) && ${q('#panel-tabs [data-tab="review"]')}.dataset.count === "1"`, 8000), "the comment shows in Studio, and the tab counts it");
const h1 = await st.ev(`window.__studio.S.doc.querySelector("h1").getAttribute("data-sl-id")`);
await st.ev(`[...document.querySelectorAll(".rv .rv-item")].find((li) => /Bigger headline/.test(li.textContent)).click()`);
ok((await st.ev(`window.__studio.S.sel`)) === h1, "clicking it selects the layer it's about");
if (process.env.REVIEW_SHOT) { // pictures of Studio's Review tab and the review page (REVIEW_SHOT=path-prefix)
  const { writeFileSync } = await import("node:fs");
  await st.ev(`(window.__studio.setPanelTab("review"), true)`);
  await sleep(800);
  writeFileSync(process.env.REVIEW_SHOT + "-studio.png", Buffer.from((await st.send("Page.captureScreenshot", { format: "png" })).data, "base64"));
  writeFileSync(process.env.REVIEW_SHOT + "-client.png", Buffer.from((await cl.send("Page.captureScreenshot", { format: "png" })).data, "base64"));
}
await st.ev(`(window.__studio.setPanelTab("review"), true)`);
await waitFor(st, `!!${q(".rv .rv-done")}`, 5000);
await st.ev(`${q(".rv .rv-done")}.click()`);
await sleep(600);
const pub = await (await fetch(`${server}/api/review/${rid}`)).json();
ok(pub.comments[0].done === true && !(await st.ev(`${q('#panel-tabs [data-tab="review"]')}.dataset.count`)), "marked done: on the server too, and the count goes");

// ── a new version, then stop ──
await st.ev(`(() => { const S = window.__studio.S; window.__studio.select(S.doc.querySelector("p").getAttribute("data-sl-id")); window.__studio.setText("Spend in 160 currencies."); window.__studio.setPanelTab("review"); return true; })()`);
await waitFor(st, `!!${q(".rv-link")}`, 5000);
await st.ev(`[...document.querySelectorAll(".rv-link button")].find((b) => /latest changes/.test(b.textContent)).click()`);
ok(await waitFor(st, `/Version 2/.test(${q(".rv-link small")}?.textContent || "")`, 30000) && (await (await fetch(`${server}/r/${rid}/0`)).text()).includes("160 currencies") && (await (await fetch(`${server}/api/review/${rid}`)).json()).comments.length === 1, "Send my latest changes: version 2 at the same link, the comment kept");
await st.ev(`(window.confirm = () => true, [...document.querySelectorAll(".rv-link button")].find((b) => /Stop sharing/.test(b.textContent)).click(), true)`);
ok(await waitFor(st, `!!${q(".rv-intro")}`, 8000) && (await fetch(`${server}/r/${rid}`)).status === 404 && !(await st.ev(`window.__studio.S.project.reviews && window.__studio.S.project.reviews["0"]`)), "Stop sharing: the link stops working and the project forgets it");
ok(!st.errors.length && !cl.errors.length, st.errors.length || cl.errors.length ? "no script errors: " + [...st.errors, ...cl.errors].join("; ").slice(0, 300) : "no script errors");

console.log(`\n${passed} passed, ${failures.length} failed`);
quit(failures.length ? 1 : 0);
