// Drives the REAL extension in Chrome for Testing and takes orders over HTTP, one at a time — for product screenshots
// and screen recordings (the website, store listings, demo videos). One browser stays up between orders, so a shot can
// be set up step by step: open a page, open the panel, click Capture, open Studio, select something, screenshot.
//
//   node scripts/drive-extension.mjs [--port 9555]            (npm run build first)
//   curl -s localhost:9555 -d '{"op":"open","url":"https://example.com/"}'
//
// Orders ({"op": …}):
//   open {url, w=1440, h=900, dpr=1}      a page in a new tab ("site")
//   panel {w=400, h=900, dpr=2}           StyleLift's side panel, opened by the extension (as a tab, sized like the panel)
//   targets                               the open tabs
//   eval {t, expr}                        evaluate in a tab (t: "site" | "panel" | "studio" | a target id)
//   size {t, w, h, dpr}                   the tab's viewport
//   shot {t, out, clip?, q?}              a screenshot (PNG, or JPEG when out ends in .jpg)
//   activate {t} · mouse {t, type, x, y, button?, clicks?, deltaY?, modifiers?} · type {t, text} · key {t, key}
//   record {t, out, start: true} … record {t, stop: true}    a screencast of the tab → MP4 (30 fps, H.264)
//   quit
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync, globSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const args = process.argv.slice(2);
const PORT = Number(args[args.indexOf("--port") + 1] || 9555);
const CFT = process.env.CHROME || globSync(join(homedir(), ".cache/puppeteer/chrome/*/chrome-mac-*/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing")).sort().pop();
const DIST = join(process.cwd(), process.env.SL_DIST || "dist");
const FFMPEG = existsSync("/usr/local/bin/ffmpeg") ? "/usr/local/bin/ffmpeg" : "ffmpeg";
if (!CFT || !existsSync(CFT)) { console.error("Needs Chrome for Testing (npx @puppeteer/browsers install chrome@stable)"); process.exit(1); }
if (!existsSync(join(DIST, "manifest.json"))) { console.error("dist/ missing: npm run build"); process.exit(1); }

const dbg = 9600 + Math.floor(Math.random() * 300);
const profile = mkdtempSync(join(tmpdir(), "sl-drive-"));
const DL = join(profile, "downloads"); mkdirSync(join(profile, "Default"), { recursive: true }); mkdirSync(DL, { recursive: true });
writeFileSync(join(profile, "Default", "Preferences"), JSON.stringify({ download: { default_directory: DL, prompt_for_download: false } }));
const chrome = spawn(CFT, [`--remote-debugging-port=${dbg}`, `--user-data-dir=${profile}`, `--load-extension=${DIST}`, `--disable-extensions-except=${DIST}`, "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--no-first-run", "--no-default-browser-check", "--window-size=1700,1100", "--hide-crash-restore-bubble",
  // SL_HOST_RULES="MAP stylelift.test 127.0.0.1:8787": a local site under a clean name (page, panel and extension alike)
  ...(process.env.SL_HOST_RULES ? [`--host-resolver-rules=${process.env.SL_HOST_RULES}`] : []), "about:blank"], { stdio: "ignore" });
const quit = (code = 0) => { try { chrome.kill("SIGKILL"); } catch {} setTimeout(() => { try { rmSync(profile, { recursive: true, force: true }); } catch {} process.exit(code); }, 300); };
process.on("SIGINT", () => quit(130)); process.on("SIGTERM", () => quit(143));

const getJSON = async (path, method = "GET") => (await fetch(`http://127.0.0.1:${dbg}${path}`, { method })).json();
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl); let id = 0; const pending = new Map(); const on = [];
  ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); } else if (m.method) for (const f of on) f(m); });
  const ready = new Promise((r) => ws.addEventListener("open", r));
  return { ready, on: (f) => on.push(f), close: () => ws.close(), send: (method, params = {}, ms = 120000) => new Promise((resolve, reject) => { const i = ++id; const t = setTimeout(() => { pending.delete(i); reject(new Error(method + " timed out")); }, ms); pending.set(i, { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } }); ws.send(JSON.stringify({ id: i, method, params })); }) };
}

for (let i = 0; i < 100; i++) { try { await getJSON("/json/version"); break; } catch { await sleep(200); } }
let extId = "", sw = null;
for (let i = 0; i < 75 && !extId; i++) {
  for (const w of (await getJSON("/json/list")).filter((t) => t.type === "service_worker" && /^chrome-extension:\/\/[a-p]{32}\//.test(t.url))) {
    const c = cdp(w.webSocketDebuggerUrl); await c.ready;
    const r = await c.send("Runtime.evaluate", { expression: "chrome.runtime.getManifest().name", returnByValue: true }).catch(() => null);
    if (r?.result?.value === "StyleLift") { extId = w.url.split("/")[2]; sw = c; break; }
    c.close();
  }
  if (!extId) await sleep(200);
}
if (!extId) { console.error("StyleLift did not load"); quit(1); }

const conns = new Map(); // target id → cdp
const named = {}; // "site" | "panel" → target id
async function target(t) {
  const list = await getJSON("/json/list");
  let tg = null;
  if (t === "studio") tg = list.filter((x) => x.type === "page" && x.url.includes(`chrome-extension://${extId}/src/studio/index.html`))[0];
  else if (named[t]) tg = list.find((x) => x.id === named[t]);
  else tg = list.find((x) => x.id === t);
  if (!tg) throw new Error(`no tab "${t}"`);
  if (!conns.has(tg.id)) { const c = cdp(tg.webSocketDebuggerUrl); await c.ready; await c.send("Page.enable").catch(() => {}); conns.set(tg.id, c); }
  return { id: tg.id, c: conns.get(tg.id), url: tg.url };
}
const evalIn = async (c, expr) => { const r = await c.send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }, 300000); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result?.value; };
const recs = new Map(); // target id → { frames, out, on }

async function order(o) {
  switch (o.op) {
    case "open": {
      const tg = await getJSON(`/json/new?${encodeURIComponent(o.url)}`, "PUT");
      named.site = tg.id;
      const { c } = await target(tg.id);
      await c.send("Emulation.setDeviceMetricsOverride", { width: o.w || 1440, height: o.h || 900, deviceScaleFactor: o.dpr || 1, mobile: false });
      await sleep(o.wait ?? 6000);
      return { id: tg.id };
    }
    case "reload": {
      // a fresh build (npm run build) loaded into the same browser; projects in the extension's storage are kept
      await sw.send("Runtime.evaluate", { expression: "chrome.runtime.reload()" }).catch(() => {});
      sw.close(); sw = null; for (const c of conns.values()) c.close(); conns.clear(); delete named.panel;
      for (let i = 0; i < 75 && !sw; i++) {
        const w = (await getJSON("/json/list")).find((t) => t.type === "service_worker" && t.url.startsWith(`chrome-extension://${extId}/`));
        if (w) { sw = cdp(w.webSocketDebuggerUrl); await sw.ready; } else await sleep(200);
      }
      return !!sw;
    }
    case "studio": {
      // reopen a Studio project by id (after a reload, say)
      await sw.send("Runtime.evaluate", { expression: `chrome.tabs.create({ url: chrome.runtime.getURL("src/studio/index.html?id=${o.id}") })`, awaitPromise: true });
      await sleep(o.wait ?? 4000);
      return true;
    }
    case "panel": {
      const before = new Set((await getJSON("/json/list")).map((x) => x.id));
      // window: true → in a window of its own next to the page (visible, so it can be recorded), like the real side panel
      const make = o.window
        ? `chrome.windows.create({ url: chrome.runtime.getURL("src/panel/index.html"), type: "popup", width: ${o.w || 400}, height: ${(o.h || 900) + 40}, left: ${o.left ?? 1200}, top: ${o.top ?? 40} })`
        : `chrome.tabs.create({ url: chrome.runtime.getURL("src/panel/index.html"), active: false })`;
      await sw.send("Runtime.evaluate", { expression: make, awaitPromise: true });
      let tg = null;
      for (let i = 0; i < 50 && !tg; i++) { tg = (await getJSON("/json/list")).find((x) => !before.has(x.id) && x.url.includes("/src/panel/index.html")); if (!tg) await sleep(200); }
      named.panel = tg.id;
      const { c } = await target(tg.id);
      await c.send("Emulation.setDeviceMetricsOverride", { width: o.w || 400, height: o.h || 900, deviceScaleFactor: o.dpr || 2, mobile: false });
      if (named.site) { await fetch(`http://127.0.0.1:${dbg}/json/activate/${named.site}`); }
      await sleep(1000);
      return { id: tg.id };
    }
    case "targets": return (await getJSON("/json/list")).filter((x) => x.type === "page").map((x) => ({ id: x.id, url: x.url.slice(0, 120), name: Object.keys(named).find((k) => named[k] === x.id) }));
    case "eval": { const { c } = await target(o.t); return evalIn(c, o.expr); }
    case "size": { const { c } = await target(o.t); await c.send("Emulation.setDeviceMetricsOverride", { width: o.w, height: o.h, deviceScaleFactor: o.dpr || 1, mobile: false }); await sleep(o.wait ?? 800); return true; }
    case "activate": { const { id } = await target(o.t); await fetch(`http://127.0.0.1:${dbg}/json/activate/${id}`); return true; }
    case "shot": {
      const { c } = await target(o.t);
      const jpg = /\.jpe?g$/i.test(o.out);
      const r = await c.send("Page.captureScreenshot", { format: jpg ? "jpeg" : "png", quality: jpg ? o.q || 90 : undefined, captureBeyondViewport: !!o.beyond, ...(o.clip ? { clip: { scale: 1, ...o.clip } } : {}) });
      mkdirSync(dirname(o.out), { recursive: true });
      writeFileSync(o.out, Buffer.from(r.data, "base64"));
      return o.out;
    }
    case "mouse": {
      const { c } = await target(o.t);
      const base = { x: o.x, y: o.y, button: o.button || "none", clickCount: o.clicks || 0, modifiers: o.modifiers || 0 }; // modifiers: 1 Alt, 2 Ctrl, 4 ⌘, 8 Shift
      if (o.type === "click") {
        await c.send("Input.dispatchMouseEvent", { ...base, type: "mouseMoved" });
        await c.send("Input.dispatchMouseEvent", { ...base, type: "mousePressed", button: "left", clickCount: o.clicks || 1 });
        await c.send("Input.dispatchMouseEvent", { ...base, type: "mouseReleased", button: "left", clickCount: o.clicks || 1 });
      } else if (o.type === "wheel") await c.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: o.x, y: o.y, deltaX: o.deltaX || 0, deltaY: o.deltaY || 0, modifiers: o.modifiers || 0 }); // Ctrl + wheel = a pinch zoom
      else await c.send("Input.dispatchMouseEvent", { ...base, type: o.type || "mouseMoved" });
      return true;
    }
    case "type": { const { c } = await target(o.t); await c.send("Input.insertText", { text: o.text }); return true; }
    case "key": { const { c } = await target(o.t); for (const type of ["keyDown", "keyUp"]) await c.send("Input.dispatchKeyEvent", { type, key: o.key, code: o.code || o.key, windowsVirtualKeyCode: o.vk || 0 }); return true; }
    case "record": {
      const { id, c } = await target(o.t);
      if (o.start) {
        const rec = { frames: [], out: o.out, on: true };
        recs.set(id, rec);
        if (!rec.hooked) c.on((m) => { if (m.method !== "Page.screencastFrame") return; const r = recs.get(id); if (r?.on) r.frames.push({ data: m.params.data, ts: m.params.metadata.timestamp }); c.send("Page.screencastFrameAck", { sessionId: m.params.sessionId }).catch(() => {}); });
        await c.send("Page.startScreencast", { format: "jpeg", quality: o.q || 90, maxWidth: o.maxW || 2880, maxHeight: o.maxH || 1800, everyNthFrame: 1 });
        return true;
      }
      const rec = recs.get(id);
      if (!rec) throw new Error("not recording");
      rec.on = false;
      await c.send("Page.stopScreencast");
      recs.delete(id);
      if (rec.frames.length < 2) throw new Error("no frames");
      const work = mkdtempSync(join(tmpdir(), "sl-drive-f-"));
      let list = "";
      rec.frames.forEach((f, i) => { const n = `f${String(i).padStart(5, "0")}.jpg`; writeFileSync(join(work, n), Buffer.from(f.data, "base64")); list += `file '${n}'\nduration ${(i < rec.frames.length - 1 ? Math.max(0.001, rec.frames[i + 1].ts - f.ts) : 0.5).toFixed(4)}\n`; });
      list += `file 'f${String(rec.frames.length - 1).padStart(5, "0")}.jpg'\n`;
      writeFileSync(join(work, "list.txt"), list);
      mkdirSync(dirname(rec.out), { recursive: true });
      execFileSync(FFMPEG, ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", join(work, "list.txt"), "-vf", "fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p", "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-movflags", "+faststart", rec.out]);
      rmSync(work, { recursive: true, force: true });
      return { out: rec.out, frames: rec.frames.length, secs: +(rec.frames.at(-1).ts - rec.frames[0].ts).toFixed(1) };
    }
    case "downloads": return globSync("*", { cwd: DL });
    case "quit": setTimeout(() => quit(0), 100); return true;
    default: throw new Error("unknown op " + o.op);
  }
}

createServer((req, res) => {
  let b = "";
  req.on("data", (c) => (b += c));
  req.on("end", async () => {
    let out;
    try { out = { ok: true, value: await order(JSON.parse(b || "{}")) }; } catch (e) { out = { ok: false, error: String(e?.message || e) }; }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(out));
  });
}).listen(PORT, "127.0.0.1", () => console.log(`StyleLift driver on http://127.0.0.1:${PORT} (extension ${extId})`));
