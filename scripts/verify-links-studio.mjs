// The Links tool in the REAL extension's Studio (Chrome for Testing): the Export menu says how many links still go back
// to the original site; the dialog lists every link by where it goes; an address typed in a row is set on the page and
// every artboard, marked, and undoable; "Make them paths on your site" changes the rest in one undo step; Show selects
// the link; the Design tab's Link field marks what it sets; in a whole-site project the change reaches every page and
// each page's own undo puts it back. Run `npm run build` first.
//   node scripts/verify-links-studio.mjs [out-dir for screenshots]
import { spawn } from "node:child_process";
import { existsSync, globSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const CHROME = process.env.CHROME || globSync(join(homedir(), ".cache/puppeteer/chrome/*/chrome-mac-*/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing")).sort().pop();
const DIST = join(process.cwd(), process.env.SL_DIST || "dist");
const SHOTS = process.argv[2] || "";
if (!CHROME || !existsSync(CHROME)) { console.error("No Chrome for Testing found (set CHROME=/path/to/binary)."); process.exit(1); }
if (!existsSync(join(DIST, "manifest.json"))) { console.error("dist/ missing: run npm run build"); process.exit(1); }
let passed = 0; const failures = [];
const ok = (c, l) => { if (c) { passed++; console.log(`  ✓ ${l}`); } else { failures.push(l); console.log(`  ✗ ${l}`); } };
const children = [];
const quit = (code) => { for (const c of children) { try { c.kill("SIGKILL"); } catch {} } process.exit(code); };
setTimeout(() => { console.log("  ✗ timed out"); quit(2); }, 180000).unref();

const PROFILE = join(tmpdir(), "sl-chrome-links-studio");
mkdirSync(PROFILE, { recursive: true });
const port = 9500 + Math.floor(Math.random() * 40);
children.push(spawn(CHROME, [`--remote-debugging-port=${port}`, `--user-data-dir=${PROFILE}`, `--load-extension=${DIST}`, `--disable-extensions-except=${DIST}`, "--no-first-run", "--no-default-browser-check", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--window-size=1500,950", "about:blank"], { stdio: "ignore" }));
const getJSON = async (p) => (await fetch(`http://127.0.0.1:${port}${p}`)).json();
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

const page = (body) => `<!doctype html><html><head><base href="https://catalis.example/"><title>Catalis</title><style>body{margin:0;font:16px/1.5 sans-serif}nav{display:flex;gap:20px;padding:20px}.button{background:#111;color:#fff;padding:10px 18px;border-radius:99px}</style></head><body>${body}</body></html>`;
const HOME = page(`<nav><a href="/">Home</a><a href="/about-us">About us</a><a href="/pricing">Pricing</a><a href="https://catalis.example/contact">Contact</a><a class="button" href="/contact">Get Started</a></nav><section><h1>Build and grow</h1><a class="button" href="/learn">Learn More</a><a href="https://twitter.com/catalis" aria-label="Twitter">tw</a><a href="#faq">FAQ</a><a href="mailto:hi@catalis.example">Email</a><a href="#">Soon</a></section>`);
const ABOUT = page(`<nav><a href="/">Home</a><a href="/pricing">Pricing</a></nav><h1>About</h1><a href="/careers">Careers</a>`);

await sw.ev(`chrome.tabs.create({ url: chrome.runtime.getURL("src/studio/index.html") })`);
let tab = null;
for (let i = 0; i < 50 && !tab; i++) { tab = (await getJSON("/json/list")).find((t) => t.type === "page" && t.url.includes("/src/studio/index.html")); if (!tab) await sleep(200); }
const st = cdp(tab.webSocketDebuggerUrl); await st.ready;
await st.send("Runtime.enable");
await sleep(1200);
const idb = (body) => `new Promise((done, fail) => { const r = indexedDB.open("stylelift-studio", 3); r.onupgradeneeded = () => { for (const s of ["projects", "pages", "scenes"]) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: s === "pages" ? "key" : "id" }); }; r.onsuccess = () => { const db = r.result; ${body} }; r.onerror = () => fail(r.error); })`;
const now = Date.now();
await st.ev(idb(`const t = db.transaction(["projects", "pages"], "readwrite");
  t.objectStore("projects").put({ id: "links-one", url: "https://catalis.example/", title: "Catalis (links test)", html: ${JSON.stringify(HOME)}, edits: {}, createdAt: ${now}, updatedAt: ${now} });
  t.objectStore("projects").put({ id: "links-site", url: "https://catalis.example/", title: "Catalis site (links test)", html: "", edits: {}, createdAt: ${now}, updatedAt: ${now}, page: 0, pageList: [{ url: "https://catalis.example/", path: "index.html", title: "Home" }, { url: "https://catalis.example/about-us", path: "about-us/index.html", title: "About" }] });
  t.objectStore("pages").put({ key: "links-site:0", projectId: "links-site", index: 0, html: ${JSON.stringify(HOME)}, edits: {} });
  t.objectStore("pages").put({ key: "links-site:1", projectId: "links-site", index: 1, html: ${JSON.stringify(ABOUT)}, edits: {} });
  t.oncomplete = () => done(true); t.onerror = () => fail(t.error);`));
const q = (s) => `document.querySelector(${JSON.stringify(s)})`;
const waitFor = async (expr, ms = 15000) => { for (let t = 0; t < ms; t += 200) { if (await st.ev(expr).catch(() => false)) return true; await sleep(200); } return false; };
const shot = async (name) => {
  if (!SHOTS) return;
  const r = await st.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, name), Buffer.from(r.data, "base64"));
};
const open = async (id) => {
  await st.ev(`(location.href = location.pathname + "?id=${id}", true)`);
  await sleep(1200);
  return waitFor(`(() => { const s = window.__studio && window.__studio.S; return !!s && s.project?.id === "${id}" && s.frames.size === 3 && [...s.frames.values()].every((f) => f.contentDocument && f.contentDocument.querySelector("nav")); })()`, 20000);
};
const linkIn = (text, frame = false) => `[...(${frame ? `[...window.__studio.S.frames.values()][1].contentDocument` : "window.__studio.S.doc"}).querySelectorAll("a")].find((a) => a.textContent.trim() === ${JSON.stringify(text)})`;

console.log("── one page ──");
ok(await open("links-one"), "Studio opened the page");
await st.ev(`${q("#export-btn")}.click()`);
ok(await waitFor(`!${q("#export-menu")}.hidden && /6 still go back to catalis\\.example/.test(${q("#links-note")}.textContent) && ${q("#export-menu [data-links]")}.classList.contains("warn")`), "the Export menu says 6 links still go back to catalis.example");
await st.ev(`${q("#export-menu [data-links]")}.click()`);
ok(await waitFor(`${q(".links-dialog")}?.open && ${q("#export-menu")}.hidden`), "Links opens from the menu");
const groups = await st.ev(`[...document.querySelectorAll(".lk-group h3")].map((h) => h.textContent)`);
ok(groups.join("|") === "Back to catalis.example6|Other sites1|On this page, email and phone2|No address yet1", `links grouped by where they go (${groups.join(", ")})`);
ok(await st.ev(`/6 links still go back to catalis\\.example/.test(${q(".lf-title")}.textContent) && /\\/about-us|\\//.test(${q(".lf-btn.primary small")}.textContent)`), "the fix box counts them and shows an example path");
ok(await st.ev(`[...document.querySelectorAll(".lk-to")].some((e) => e.textContent === "Opens catalis.example/about-us")`), "a path that still goes to the original site says where it opens");
await shot("links-dialog.png");

// one row
await st.ev(`(() => { const row = [...document.querySelectorAll(".lk-row")].find((r) => r.querySelector(".lk-label").textContent === "Pricing"); const i = row.querySelector(".lk-url"); i.value = "/plans"; i.dispatchEvent(new Event("change")); })()`);
ok(await st.ev(`${linkIn("Pricing")}.getAttribute("href") === "/plans" && ${linkIn("Pricing")}.hasAttribute("data-sl-link") && ${linkIn("Pricing", true)}.getAttribute("href") === "/plans"`), "an address typed in a row is set on the page and the artboards, marked as set");
ok(await waitFor(`/5 links still go back/.test(${q(".lf-title")}?.textContent || "") && [...document.querySelectorAll(".lk-group h3")].some((h) => h.textContent === "Paths on your site1")`), "the list follows: 5 left, Pricing now under Paths on your site");
await st.ev(`window.__studio.undo()`);
ok(await st.ev(`${linkIn("Pricing")}.getAttribute("href") === "/pricing" && !${linkIn("Pricing")}.hasAttribute("data-sl-link")`), "undo puts the old address back");
await st.ev(`window.__studio.redo()`);

// all at once
const historyBefore = await st.ev(`window.__studio.S.history.length`);
await st.ev(`window.__studio.linksPanel.open()`);
await st.ev(`${q(".lf-btn.primary")}.click()`);
ok(await waitFor(`${q(".links-fix.ok")} && /No link on this page goes back to catalis\\.example/.test(${q(".links-fix.ok")}.textContent)`), "Make them paths on your site: nothing goes back any more");
ok(await st.ev(`${linkIn("Contact")}.getAttribute("href") === "/contact" && ${linkIn("About us")}.getAttribute("href") === "/about-us" && ${linkIn("Home")}.getAttribute("href") === "/" && ${linkIn("Learn More", true)}.getAttribute("href") === "/learn" && ${linkIn("Contact")}.hasAttribute("data-sl-link")`), "full addresses and paths alike became marked paths, on the artboards too");
ok(await st.ev(`[...window.__studio.S.doc.querySelectorAll("a")].find((a) => a.getAttribute("aria-label") === "Twitter").getAttribute("href") === "https://twitter.com/catalis"`), "other sites left alone");
ok(await st.ev(`window.__studio.S.history.length`) === historyBefore + 1, "all of it is one undo step");
ok(await waitFor(`/Undo puts them back/.test(${q("#toast")}.textContent)`), "a toast says how many changed and that undo puts them back");
await shot("links-dialog-fixed.png");
// pointed back, then paths again (the button on Paths on your site)
await st.ev(`[...document.querySelectorAll(".lk-gbtn")].find((b) => /Point them at catalis\\.example/.test(b.textContent)).click()`);
ok(await waitFor(`${linkIn("About us")}.getAttribute("href") === "https://catalis.example/about-us"`), "Point them at catalis.example makes them full addresses again");
await st.ev(`window.__studio.undo()`);
// the domain form
await st.ev(`window.__studio.undo()`);
await st.ev(`window.__studio.linksPanel.open()`);
await st.ev(`(() => { const i = ${q(".lf-domain input")}; i.value = "mysite.com"; i.dispatchEvent(new Event("input")); ${q(".lf-domain")}.requestSubmit(); })()`);
ok(await waitFor(`${linkIn("About us")}.getAttribute("href") === "https://mysite.com/about-us" && ${linkIn("Pricing")}.getAttribute("href") === "/plans"`), "Use my domain moves the rest to mysite.com and leaves the one you set");

// Show, and the Design tab's Link field
await st.ev(`[...document.querySelectorAll(".lk-row")].find((r) => r.querySelector(".lk-label").textContent === "Get Started").querySelector(".lk-show").click()`);
ok(await waitFor(`!${q(".links-dialog")}.open && window.__studio.S.sel === ${linkIn("Get Started")}.getAttribute("data-sl-id")`), "Show closes the dialog and selects the link");
ok(await waitFor(`[...document.querySelectorAll("#props .sec h4")].some((h) => /Link/.test(h.textContent)) && [...document.querySelectorAll("#props button.mini")].some((b) => /All links on this page/.test(b.textContent))`), "the Link section has All links on this page");
await st.ev(`(() => { const f = [...document.querySelectorAll("#props .sec")].find((s) => /Link/.test(s.querySelector("h4")?.textContent || "")); const i = f.querySelector("input"); i.value = "/start"; i.dispatchEvent(new Event("change")); })()`);
ok(await st.ev(`${linkIn("Get Started")}.getAttribute("href") === "/start" && ${linkIn("Get Started")}.hasAttribute("data-sl-link")`), "the Link field sets and marks the address");
const exported = await st.ev(`window.__studio.exportHtml(window.__studio.S.doc, window.__studio.S.edits)`);
ok(/href="\/start" data-sl-link/.test(exported) || /data-sl-link[^>]*href="\/start"/.test(exported), "the page handed to the exports carries the mark (the exporters take it off)");
ok(await waitFor(`window.__studio.S.project.html.includes('href="/start"')`), "saved with the project");

console.log("── the panel's tabs ──");
// a real click (not .click()): it lands on whatever is drawn at that spot
const realClick = async (sel) => {
  const r = await st.ev(`(() => { const b = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
  const hit = await st.ev(`document.elementFromPoint(${r.x}, ${r.y})?.closest("button")?.dataset.tab || ""`);
  for (const type of ["mousePressed", "mouseReleased"]) await st.send("Input.dispatchMouseEvent", { type, x: r.x, y: r.y, button: "left", clickCount: 1 });
  return hit;
};
await st.ev(`window.__studio.select(${linkIn("Get Started")}.getAttribute("data-sl-id"))`);
ok(await st.ev(`${q("#panel-tabs")}.getBoundingClientRect().height >= 28`), "with a layer selected (a tall panel) the tabs keep their height");
ok(await realClick('#panel-tabs [data-tab="brand"]') === "brand" && await waitFor(`!!${q("#props .bk")}`), "a click on Brand reaches the tab and opens it");
ok(await st.ev(`${q("#panel-tabs")}.getBoundingClientRect().height >= 28`), "with the Brand panel open the tabs are still there");
ok(await realClick('#panel-tabs [data-tab="design"]') === "design" && await waitFor(`!${q("#props .bk")} && ${q('#panel-tabs [data-tab="design"]')}.classList.contains("on")`), "and a click on Design goes back");
await st.ev(`document.querySelector(".right").scrollTop = 300`);
ok(await realClick('#panel-tabs [data-tab="inspect"]') === "inspect", "scrolled down, the tabs stay on top and take the click");

console.log("── whole site ──");
ok(await open("links-site"), "Studio opened the site project");
await st.ev(`window.__studio.linksPanel.open()`);
const siteGroups = await st.ev(`[...document.querySelectorAll(".lk-group h3")].map((h) => h.textContent)`);
ok(siteGroups.includes("Pages in this project2") && siteGroups.includes("Back to catalis.example4"), `links to the project's own pages are told apart (${siteGroups.join(", ")})`);
ok(await st.ev(`${q(".lf-every input")}?.checked && /On all 2 pages/.test(${q(".lf-every")}.textContent)`), "an On all 2 pages box, on");
await st.ev(`${q(".lf-btn.primary")}.click()`);
ok(await waitFor(`/on 2 pages/.test(${q("#toast")}.textContent)`), "the toast says it reached 2 pages");
const about = await st.ev(idb(`const t = db.transaction("pages", "readonly"); const g = t.objectStore("pages").get("links-site:1"); g.onsuccess = () => done(g.result.html); g.onerror = () => fail(g.error);`));
ok(/<a href="\/careers" data-sl-link="">Careers<\/a>/.test(about) && /<a href="\/pricing" data-sl-link="">Pricing<\/a>/.test(about) && /<a href="\/">Home<\/a>/.test(about), "the other page was changed and saved (its link to the captured home page left for the export to point at)");
await st.ev(`window.__studio.openPage(1)`);
ok(await waitFor(`window.__studio.S.page === 1 && ${linkIn("Careers")}?.getAttribute("href") === "/careers"`), "opening it shows the change");
await st.ev(`window.__studio.undo()`);
ok(await waitFor(`!${linkIn("Careers")}.hasAttribute("data-sl-link") && !${linkIn("Pricing")}.hasAttribute("data-sl-link") && ${linkIn("Pricing")}.getAttribute("href") === "/pricing"`), "that page's own undo puts its links back as they were");

ok(!st.errors.length, `no errors in Studio${st.errors.length ? ": " + st.errors.slice(0, 3).join(" | ") : ""}`);
console.log(`\n${passed} passed, ${failures.length} failed`);
quit(failures.length ? 1 : 0);
