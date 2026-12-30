// The Pro lock, through the REAL extension and StyleLift's own server: a Free browser exports a page as HTML with no
// account made; React, Elementor, Figma, whole sites and publishing open the plans instead, in the panel and in Studio;
// signing in with an emailed code to a Pro account lets the export carry on; a paid plan keeps working while the server
// is down; signing out locks it again; the MCP driver says a format is locked straight away; the web API too.
//   npm run build:test && node scripts/verify-pro-lock.mjs     (PRO_SHOT=path-prefix saves pictures of the dialogs)
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { testBuild } from "./test-build.mjs";

const DIST = testBuild({ local: true });
const tmp = mkdtempSync(join(tmpdir(), "sl-pro-lock-"));
process.env.STYLELIFT_DIST = DIST;
process.env.STYLELIFT_HOME = join(tmp, "home"); // never this computer's own sign-in
const { StyleLift, accountFile } = await import("../mcp-server/driver.mjs");

let passed = 0; const failures = [];
const ok = (c, l) => { if (c) { passed++; console.log(`  ✓ ${l}`); } else { failures.push(l); console.log(`  ✗ ${l}`); } };
let site = null;
const sl = new StyleLift({ outRoot: join(tmp, "out") });
const quit = async (code) => { site?.kill("SIGKILL"); await sl.stop(); await sleep(1700); rmSync(tmp, { recursive: true, force: true }); process.exit(code); };
setTimeout(() => { console.log("  ✗ timed out"); void quit(2); }, 240000).unref();

const page = createServer((q, res) => { res.setHeader("content-type", "text/html"); res.end(`<!doctype html><title>Lumi</title><style>body{margin:0;font:18px Georgia,serif}.hero{padding:60px;background:#f4f1ea}</style><section class="hero"><h1>Pay like a local</h1><p>Spend in 150 currencies.</p></section><footer>Footer</footer>`); });
await new Promise((r) => page.listen(0, "127.0.0.1", r));
const url = `http://127.0.0.1:${page.address().port}/`;

const ADMIN = "admin-key-for-tests-0123456789", OUTBOX = join(tmp, "outbox.jsonl"), sitePort = 8300 + Math.floor(Math.random() * 90);
const server = `http://127.0.0.1:${sitePort}`;
const startSite = async () => {
  site = spawn(process.execPath, ["web/server.mjs", "--port", String(sitePort)], { stdio: "ignore", env: { ...process.env, MONGODB_URI: "", PAYSTACK_TEST_SECRET_KEY: "", PAYSTACK_LIVE_SECRET_KEY: "", STRIPE_TEST_SECRET_KEY: "", DEEPSEEK_API_KEY: "", RESEND_API_KEY: "", POSTHOG_PROJECT_TOKEN: "", BROWSERLESS_TOKEN: "test-only", STYLELIFT_ADMIN_KEY: ADMIN, STYLELIFT_AUTH_OUTBOX: OUTBOX, STYLELIFT_DATA_DIR: join(tmp, "data") } });
  for (let i = 0; i < 80; i++) { try { await fetch(server + "/"); return; } catch { await sleep(150); } }
};
await startSite();
const accounts = () => { try { return JSON.parse(readFileSync(join(tmp, "data", "ai-accounts.json"), "utf8")).accounts; } catch { return {}; } };
const lastCode = () => JSON.parse(readFileSync(OUTBOX, "utf8").trim().split("\n").pop()).code;
const setPlan = (account, plan) => fetch(`${server}/api/admin/plan`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${ADMIN}` }, body: JSON.stringify({ account, plan }) });
const shot = async (c, name) => { if (process.env.PRO_SHOT) writeFileSync(`${process.env.PRO_SHOT}-${name}.png`, Buffer.from((await c.send("Page.captureScreenshot", { format: "png" })).data, "base64")); };
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl); let id = 0; const pend = new Map(); const errors = [];
  ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); });
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pend.set(i, (m) => (m.error ? rej(new Error(m.error.message)) : res(m.result))); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expression) => { const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || "failed"); return r.result.value; };
  return { ready: new Promise((r) => ws.addEventListener("open", r)), send, ev, errors, close: () => ws.close() };
}
const waitFor = async (ev, expr, ms = 20000) => { for (let t = 0; t < ms; t += 200) { if (await ev(expr).catch(() => false)) return true; await sleep(200); } return false; };
const GATE = `document.querySelector("dialog.pro-gate[open]")`;
const press = (ev, t) => ev(`(() => { const b = [...${GATE}.querySelectorAll("button, a")].find((b) => b.textContent.startsWith(${JSON.stringify(t)})); if (!b) throw new Error("no " + ${JSON.stringify(t)}); b.click(); return true; })()`);
const tagged = (ev, sel, how = "n.textContent.trim()") => ev(`[...document.querySelectorAll(${JSON.stringify(sel)})].filter((n) => /Pro/.test(getComputedStyle(n, "::after").content)).map((n) => ${how})`);

try {
  // ── the MCP driver on Free ──
  await sl.start();
  await sl.sw.send("Runtime.evaluate", { expression: `chrome.storage.local.set({ aiServer: ${JSON.stringify(server)} })`, awaitPromise: true });
  const free = await sl.exportPage(url, "html");
  ok(free.ok && existsSync(join(free.folder, "index.html")), `Free exports a page as HTML (${free.status})`);
  const t0 = Date.now(), locked = await sl.exportPage(url, "react");
  ok(!locked.ok && !locked.files.length && /come with Pro and Team/.test(locked.status) && /sign-in\.mjs/.test(locked.status) && Date.now() - t0 < 60000, `the MCP driver says React is locked straight away, and how to sign in`);
  ok(Object.keys(accounts()).length === 0, "none of that made an account on the server");

  // ── the panel ──
  await sl.withPage(url, async ({ ev, click, status, activate }) => {
    const view = async (scope) => { await activate(); await ev(`(document.querySelector("#source-btn").click(), true)`); await waitFor(ev, `[...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "${scope}")`); await click(scope); await sleep(200); };
    const panelT = (await sl.json("/json/list")).find((t) => /src\/panel\/index\.html/.test(t.url));
    const pc = cdp(panelT.webSocketDebuggerUrl); await pc.ready; await pc.send("Runtime.enable");
    await view("This page");
    const tags = (await tagged(ev, ".btn")).sort();
    ok(JSON.stringify(tags) === JSON.stringify([".jsx", "Copy to Figma", "Elementor (.json)", "Figma (.zip)", "Next.js (.zip)", "React (.zip)", "Send to WordPress"].sort()), `This page: Pro labels on the paid formats only (${tags.join(", ")})`);
    // at the side panel's own width, the labels don't push a button's text out
    await pc.send("Emulation.setDeviceMetricsOverride", { width: 360, height: 900, deviceScaleFactor: 2, mobile: false });
    const spill = await ev(`[...document.querySelectorAll(".btn[data-pro]")].filter((b) => b.scrollWidth > b.clientWidth + 1 || b.getBoundingClientRect().right > innerWidth).map((b) => b.textContent)`);
    ok(!spill.length && !(await ev(`document.documentElement.scrollWidth > innerWidth`)), `the labels fit at the side panel's width${spill.length ? ": not " + spill.join(", ") : ""}`);
    await shot(pc, "panel-narrow");
    await pc.send("Emulation.clearDeviceMetricsOverride");
    const closed = async (label, title) => {
      await click(label);
      const seen = await waitFor(ev, `${GATE} && ${GATE}.querySelector("h2").textContent === ${JSON.stringify(title)}`, 8000);
      if (seen) await press(ev, "Not now");
      const back = await waitFor(ev, `!${GATE} && !document.querySelector(".btn.running")`, 5000);
      return seen && back && (await status()).text.startsWith(title);
    };
    const wrong = [];
    for (const [l, t] of [["Next.js (.zip)", "React and Next.js exports come with Pro and Team"], [".jsx", "React and Next.js exports come with Pro and Team"], ["Elementor (.json)", "Elementor and WordPress come with Pro and Team"], ["Send to WordPress", "Elementor and WordPress come with Pro and Team"], ["Copy to Figma", "Figma layers come with Pro and Team"], ["Figma (.zip)", "Figma layers come with Pro and Team"]]) if (!(await closed(l, t))) wrong.push(l);
    ok(!wrong.length, `every paid format on a page opens the plans, and Not now stops it${wrong.length ? ": not " + wrong.join(", ") : ""}`);
    await click("Whole site"); await sleep(200);
    for (const l of ["Edit site in Studio", "Next.js site (.zip)", "HTML site (.zip)", "Single-file pages (.zip)", "Live mirror (.zip)"]) if (!(await closed(l, "Whole sites come with Pro and Team"))) wrong.push(l);
    ok(!wrong.length, `every whole site button does too${wrong.length ? ": not " + wrong.join(", ") : ""}`);
    // after an HTML export (free), publishing asks
    await click("This page"); await sleep(200);
    await activate();
    await click("HTML (.zip)");
    await waitFor(ev, `/Exported HTML project/.test(document.querySelector("#status").textContent)`, 60000);
    ok(await closed("Publish to Netlify", "One click publishing comes with Pro and Team"), "publishing a free export opens the plans");

    // sign in with a code: a new account is Free; once it's Pro, the export that was asked for carries on
    await activate();
    await click("React (.zip)");
    await waitFor(ev, `!!${GATE}`);
    await shot(pc, "panel-plans");
    ok((await ev(`${GATE}.querySelector("a.main").href`)) === `${server}/pricing`, "See the plans goes to the pricing page");
    await press(ev, "Already have Pro");
    await ev(`(() => { const f = ${GATE}.querySelector("input"); f.value = "not an email"; f.form.requestSubmit(); return true; })()`);
    ok(await waitFor(ev, `/valid email/i.test(${GATE}.querySelector(".pg-bad")?.textContent || "")`, 6000), "a wrong email is explained");
    await ev(`(() => { const f = ${GATE}.querySelector("input"); f.value = "ada@example.com"; f.form.requestSubmit(); return true; })()`);
    ok(await waitFor(ev, `!!${GATE}.querySelector("#pg-code:not(:disabled)")`, 8000), "it asks for the emailed code");
    await shot(pc, "panel-code");
    const type = (v) => ev(`(() => { const f = ${GATE}.querySelector("#pg-code"); f.value = "${v}"; f.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
    const right = lastCode();
    await type(right === "111111" ? "222222" : "111111");
    ok(await waitFor(ev, `/isn't right/.test(${GATE}.querySelector(".pg-bad")?.textContent || "") && !!${GATE}.querySelector("#pg-code:not(:disabled)")`, 8000), "a wrong code is explained, and can be typed again");
    await type(right);
    ok(await waitFor(ev, `/ada@example.com is on the Free plan/.test(${GATE}.textContent)`, 8000), "signed in to a Free account, it says so");
    await shot(pc, "panel-free");
    const id = Object.keys(accounts())[0];
    await setPlan(id, "pro");
    await activate();
    await press(ev, "I've upgraded");
    ok(await waitFor(ev, `!${GATE} && /Exported React/.test(document.querySelector("#status").textContent)`, 60000), "upgraded and checked again, the React export carries on by itself");
    ok((await tagged(ev, ".btn")).length === 0, "the Pro labels are gone");
    writeFileSync(join(tmp, "token"), await ev(`chrome.storage.local.get("aiAccount").then((s) => s.aiAccount.token)`));

    // the server is down: a paid plan confirmed lately still exports
    site.kill("SIGKILL"); await sleep(400);
    await ev(`(document.querySelector("#status").textContent = "", true)`);
    await click("Elementor (.json)");
    ok(await waitFor(ev, `/Exported an Elementor template/.test(document.querySelector("#status").textContent)`, 60000), "with the server down, a paid account still exports");
    await ev(`chrome.storage.local.get("aiAccount").then((s) => { delete s.aiAccount.paid; return chrome.storage.local.set(s); })`);
    await click("Elementor (.json)");
    ok(await waitFor(ev, `/couldn't check your plan/.test(document.querySelector("#status").textContent)`, 15000) && !(await ev(`!!${GATE}`)), "never confirmed and offline: it asks to check the connection, without the plans");
    await startSite();
    ok(!pc.errors.length, `no errors in the panel${pc.errors.length ? ": " + pc.errors[0] : ""}`);
    pc.close();
  });

  // ── Studio ──
  const token = readFileSync(join(tmp, "token"), "utf8");
  const set = (o) => sl.sw.send("Runtime.evaluate", { expression: `chrome.storage.local.set(${JSON.stringify(o)})`, awaitPromise: true });
  await set({ aiAccount: {} });
  const tab = await sl.json(`/json/new?${encodeURIComponent(`chrome-extension://${sl.extId}/src/studio/index.html`)}`, "PUT");
  const st = cdp(tab.webSocketDebuggerUrl); await st.ready; await st.send("Runtime.enable");
  ok(await waitFor(st.ev, `[...document.querySelectorAll(".home-actions button")].some((b) => /Open a Figma design/.test(b.textContent))`), "Studio's home opens");
  await st.ev(`(document.querySelector(".home-actions button").click(), true)`);
  ok(await waitFor(st.ev, `/Opening Figma designs/.test(${GATE}?.textContent || "")`, 8000), "opening a Figma design shows the plans");
  await press(st.ev, "Not now");
  await st.ev(`new Promise((done, fail) => { const r = indexedDB.open("stylelift-studio", 3); r.onsuccess = () => { const t = r.result.transaction("projects", "readwrite"); t.objectStore("projects").put({ id: "lock-test", url: ${JSON.stringify(url)}, title: "Lumi", html: "<!doctype html><html><head><title>Lumi</title></head><body><section class='hero'><h1>Pay like a local</h1></section></body></html>", edits: {}, createdAt: 1, updatedAt: 1 }); t.oncomplete = () => done(true); t.onerror = () => fail(t.error); }; })`);
  await st.ev(`(location.href = location.pathname + "?id=lock-test", true)`);
  await sleep(1200);
  ok(await waitFor(st.ev, `!!window.__studio?.S.doc && document.documentElement.classList.contains("pro-locked")`), "a project opens on Free");
  await st.ev(`(document.querySelector("#export-btn").click(), true)`);
  const menu = await tagged(st.ev, "#export-menu [data-export]", "n.dataset.export");
  ok(JSON.stringify(menu.sort()) === JSON.stringify(["elementor", "figma", "figma-copy", "next", "react", "site-html", "site-next"]), `the Export menu labels the paid formats (${menu.join(", ")})`);
  await shot(st, "studio-menu");
  await st.ev(`(document.querySelector('[data-export="next"]').click(), true)`);
  ok(await waitFor(st.ev, `/React and Next.js/.test(${GATE}?.textContent || "")`, 8000), "Next.js opens the plans in Studio");
  await shot(st, "studio-plans");
  await press(st.ev, "Not now");
  await st.ev(`(document.querySelector('[data-export="html"]').click(), true)`);
  ok(await waitFor(st.ev, `/^Exported \\d+ files/.test(document.querySelector("#toast").textContent)`, 30000), "HTML still exports on Free");
  await set({ aiAccount: { server, token } });
  ok(await waitFor(st.ev, `!document.documentElement.classList.contains("pro-locked")`, 8000), "signed in elsewhere in the extension, Studio unlocks");
  await st.ev(`(document.querySelector("#toast").textContent = "", document.querySelector('[data-export="next"]').click(), true)`);
  ok(await waitFor(st.ev, `/^Exported \\d+ files/.test(document.querySelector("#toast").textContent)`, 30000), "and Next.js exports");
  await setPlan(token.split(".")[0], "free");
  await st.ev(`chrome.storage.local.get("aiAccount").then((s) => { s.aiAccount.paid.at -= 3600000; return chrome.storage.local.set(s); })`);
  ok(await waitFor(st.ev, `document.documentElement.classList.contains("pro-locked")`, 10000), "when the plan ends, it locks again");
  ok(!st.errors.length, `no errors in Studio${st.errors.length ? ": " + st.errors[0] : ""}`);
  await setPlan(token.split(".")[0], "pro");

  // ── the MCP server's own sign-in ──
  await sl.signIn("ada@example.com");
  const mcp = await sl.signIn("ada@example.com", lastCode());
  ok(mcp.paid === true && JSON.parse(readFileSync(accountFile(), "utf8")).token, "sign-in.mjs's sign-in works and is kept for the next run");
  const el = await sl.exportPage(url, "elementor");
  ok(el.ok && el.files.some((f) => /\.elementor( \(\d+\))?\.json$/.test(f)), `and the driver then exports a paid format (${el.files.map((f) => f.split("/").pop()).join(", ") || el.status})`);

  // ── the website's capture API ──
  const web = await fetch(`${server}/api/capture`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: "https://example.com", kind: "figma" }) });
  ok(web.status === 402, "the web API keeps Figma layers for paid accounts");
} catch (e) {
  ok(false, `ERROR ${e?.stack || e}`);
}
page.close();
console.log(`\n${passed} passed, ${failures.length} failed`);
await quit(failures.length ? 1 : 0);
