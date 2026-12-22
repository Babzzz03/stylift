// Bulk adding on this computer: works through the Kits tab's queue with Chrome here (no hosted browser, no Browserless
// time), and sends what it measured on each site to the StyleLift site, which writes the design system entry (hidden
// until you show it) with the same AI write-up and checks as the server's own Extract.
//
//   npm run bulk                                  the site in STYLELIFT_SITE_URL, else https://stylelift.org
//   npm run bulk -- --site http://localhost:8787  another server (a test one on this computer)
//   npm run bulk -- --watch                       keep waiting for new addresses when the queue is empty
//   npm run bulk -- --show                        open Chrome in a window, to watch it work
//
// The admin key is read from STYLELIFT_ADMIN_KEY (the environment or the git-ignored .env.local) and sent only to
// that site, over https (or to this computer). Ctrl+C stops after putting the current address back in the queue.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { homedir, hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { captureRemote, localEnv } from "./browserless.mjs";
import { robotsAllows } from "./robots.mjs";

const args = process.argv.slice(2);
const has = (n) => args.includes(`--${n}`);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : d; };
const env = { ...localEnv(), ...process.env };
const site = String(opt("site", env.STYLELIFT_SITE_URL || "https://stylelift.org")).replace(/\/+$/, "");
const key = env.STYLELIFT_ADMIN_KEY || "";
const watch = has("watch"), show = has("show"), most = Number(opt("max", 0)) || Infinity;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (m) => console.log(m);

if (has("help")) { say(readFileSync(new URL(import.meta.url), "utf8").split("\n").filter((l) => l.startsWith("//")).map((l) => l.slice(3)).join("\n")); process.exit(0); }
let target;
try { target = new URL(site); } catch { say(`That isn't a web address: ${site}`); process.exit(1); }
if (target.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(target.hostname)) { say("The admin key only goes over https (or to this computer)."); process.exit(1); }
if (key.length < 24) { say("Set STYLELIFT_ADMIN_KEY in .env.local: the same admin key you sign in with at /admin."); process.exit(1); }

/** Chrome for Testing if it's installed (as for StyleLift's own tests), else Chrome or Chromium. */
function findChrome() {
  if (env.STYLELIFT_CHROME) return env.STYLELIFT_CHROME;
  const cft = join(homedir(), ".cache/puppeteer/chrome"), found = [];
  if (existsSync(cft)) for (const v of readdirSync(cft)) for (const p of ["chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing", "chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing", "chrome-linux64/chrome", "chrome-win64/chrome.exe"]) if (existsSync(join(cft, v, p))) found.push(join(cft, v, p));
  if (found.length) return found.sort().pop();
  for (const p of ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"]) if (existsSync(p)) return p;
  return null;
}

/** A Chrome of our own, with a fresh profile, and the address of its DevTools. */
async function launch(exe) {
  const profile = mkdtempSync(join(tmpdir(), "stylelift-bulk-"));
  const proc = spawn(exe, [
    ...(show ? [] : ["--headless=new"]), "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check",
    "--hide-scrollbars", "--mute-audio", "--window-size=1440,900", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "about:blank",
  ], { stdio: "ignore" });
  const file = join(profile, "DevToolsActivePort");
  for (let i = 0; i < 150; i++) {
    const lines = existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : [];
    if (lines.length >= 2) return { ws: `ws://127.0.0.1:${lines[0]}${lines[1]}`, stop: () => { try { proc.kill(); } catch {} setTimeout(() => rmSync(profile, { recursive: true, force: true }), 1500).unref(); } };
    await sleep(200);
  }
  try { proc.kill(); } catch {}
  throw new Error("Chrome didn't start.");
}

async function call(path, body, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(site + path, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${key}` }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(180000) });
      const d = await r.json().catch(() => ({}));
      if (r.status === 401) { say("The site didn't accept the admin key (STYLELIFT_ADMIN_KEY): is it the one the site uses?"); process.exit(1); }
      if (!r.ok) throw Object.assign(new Error(d.error || `The site answered ${r.status}.`), { status: r.status });
      return d;
    } catch (e) {
      if (i >= tries || (e.status && e.status < 500)) throw e;
      await sleep(2000 * i);
    }
  }
}

const exe = findChrome();
if (!exe) { say("Chrome wasn't found. Install Google Chrome, or set STYLELIFT_CHROME to its path."); process.exit(1); }
say(`Bulk adding for ${target.host} with ${exe.split("/").pop()}${watch ? " (waiting for new addresses when the queue is empty)" : ""}. Ctrl+C to stop.`);
let chrome = await launch(exe);
let current = "", done = 0, failed = 0, skipped = 0, handled = 0;
const t0 = Date.now();
const summary = () => say(`\n${done} added, ${failed} failed, ${skipped} skipped, in ${Math.round((Date.now() - t0) / 60000)} min. They're hidden until you show them: ${site}/admin (Kits).`);
let stopping = false;
process.on("SIGINT", async () => {
  if (stopping) process.exit(1);
  stopping = true;
  say("\nStopping…");
  if (current) await call(`/api/admin/kits/bulk/${current}`, { action: "retry" }, 1).catch(() => {}); // back in the queue
  chrome.stop();
  summary();
  process.exit(0);
});

while (!stopping && handled < most) {
  let c;
  try { c = await call("/api/admin/kits/bulk/claim", { name: hostname() }); }
  catch (e) { say(`Couldn't reach ${target.host}: ${e.message}`); if (!watch) break; await sleep(30000); continue; }
  if (c.stop) { say(c.stop); break; }
  if (!c.job) { if (!watch) { say("The queue is empty."); break; } await sleep(15000); continue; }
  const { id, url } = c.job;
  current = id;
  handled++;
  const t = Date.now();
  process.stdout.write(`[${c.left} left] ${url} … `);
  const allowed = await robotsAllows(url);
  let res;
  try {
    if (!allowed.ok) res = await call(`/api/admin/kits/bulk/${id}/result`, allowed.retry ? { error: allowed.reason } : { skipped: allowed.reason });
    else {
      let cap;
      try { cap = await captureRemote(url, { kind: "design", shot: true, browser: chrome.ws, sessionMs: 120000 }); }
      catch (e) {
        // a Chrome that went away is started again for the next one
        if (/reach Chrome|closed|Target|WebSocket/i.test(String(e?.message))) { chrome.stop(); chrome = await launch(exe); }
        throw e;
      }
      res = await call(`/api/admin/kits/bulk/${id}/result`, { capture: { tokens: cap.tokens, shot: cap.shot, icons: cap.icons, seconds: cap.seconds } });
    }
  } catch (e) {
    res = await call(`/api/admin/kits/bulk/${id}/result`, { error: String(e?.message || e).slice(0, 280) }).catch(() => ({ status: "failed", error: e?.message }));
  }
  current = "";
  const s = Math.round((Date.now() - t) / 1000);
  if (res.status === "done") { done++; say(`added as /kits/${res.slug} (${s} s)`); }
  else if (res.status === "skipped") { skipped++; say(`skipped: ${res.error}`); }
  else { failed++; say(`failed: ${res.error || "?"}`); }
  if (handled % 25 === 0) { chrome.stop(); chrome = await launch(exe); } // a fresh Chrome now and then keeps memory down
}
chrome.stop();
summary();
