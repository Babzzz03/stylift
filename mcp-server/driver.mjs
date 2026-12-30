// StyleLift's own extension, driven in Chrome for Testing — the same captures and exports a person gets from the
// panel's buttons, for AI assistants (see server.mjs). One browser, started on first use and closed when idle; one
// job at a time (a capture uses the whole machine). Everything is logged to stderr: stdout is the MCP channel.
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.error("[stylelift]", ...a);

/** Chrome for Testing (branded Chrome no longer loads unpacked extensions from the command line). */
export function findChrome() {
  if (process.env.STYLELIFT_CHROME) return process.env.STYLELIFT_CHROME;
  const root = join(homedir(), ".cache/puppeteer/chrome");
  if (!existsSync(root)) return null;
  const found = [];
  for (const v of readdirSync(root)) {
    for (const plat of ["chrome-mac-arm64", "chrome-mac-x64"]) {
      const p = join(root, v, plat, "Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing");
      if (existsSync(p)) found.push(p);
    }
    const lin = join(root, v, "chrome-linux64", "chrome");
    if (existsSync(lin)) found.push(lin);
    const win = join(root, v, "chrome-win64", "chrome.exe");
    if (existsSync(win)) found.push(win);
  }
  return found.sort().pop() || null;
}

/** The built extension: STYLELIFT_DIST, else the repository's dist/ next to this folder. */
export function findDist() {
  const d = process.env.STYLELIFT_DIST || resolve(here, "..", "dist");
  return existsSync(join(d, "manifest.json")) ? d : null;
}

/** The StyleLift account this computer signed in to (sign-in.mjs): its token, readable by this user only. */
export const accountFile = () => join(process.env.STYLELIFT_HOME || join(homedir(), ".stylelift"), "account.json");
function savedAccount() {
  try { return JSON.parse(readFileSync(accountFile(), "utf8")); } catch { return null; }
}
/** What StyleLift says when a format isn't on the account's plan (src/shared/pro-gate.ts). */
const LOCKED = /comes? with Pro and Team/i;

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
    }
  });
  const send = (method, params = {}, ms = 120000) =>
    new Promise((res, rej) => {
      const i = ++id;
      const t = setTimeout(() => { pending.delete(i); rej(new Error(`${method} timed out`)); }, ms);
      pending.set(i, { resolve: (v) => { clearTimeout(t); res(v); }, reject: (e) => { clearTimeout(t); rej(e); } });
      ws.send(JSON.stringify({ id: i, method, params }));
    });
  return { ready: new Promise((r, j) => { ws.addEventListener("open", () => r()); ws.addEventListener("error", j); }), send, close: () => { try { ws.close(); } catch {} } };
}

/** The panel's buttons for each kind of export, and what its status line says when it is done. */
export const PAGE_FORMATS = {
  html: { label: "HTML (.zip)", done: /Exported HTML project/i },
  react: { label: "React (.zip)", done: /^Exported/i },
  nextjs: { label: "Next.js (.zip)", done: /^Exported/i },
  elementor: { label: "Elementor (.json)", done: /Exported an Elementor template/i },
  figma: { label: "Figma (.zip)", done: /Exported for Figma/i },
  "single-file": { label: "HTML file", done: /Exported a self-contained single-file page/i },
  "live-mirror": { label: "Live mirror (.zip)", done: /Live mirror downloaded|^Exported/i },
};
export const SITE_FORMATS = {
  "html-site": { label: "HTML site (.zip)", done: /^Exported \d+ page/i },
  "nextjs-site": { label: "Next.js site (.zip)", done: /^Exported \d+ page/i },
  "single-file-pages": { label: "Single-file pages (.zip)", done: /^Exported \d+ page/i },
};

export class StyleLift {
  // prepare: optional JavaScript run in the page after it loads and before the capture (scripted captures, like
  // closing a demo's promo banner); the panel's buttons do the rest as usual
  constructor({ outRoot = process.env.STYLELIFT_OUT || join(homedir(), "StyleLift", "exports"), idleMs = 10 * 60000, prepare = "" } = {}) {
    this.outRoot = outRoot;
    this.prepare = prepare;
    this.idleMs = idleMs;
    this.queue = Promise.resolve();
    this.proc = null;
  }

  /** Runs jobs one after another. */
  run(job) {
    const next = this.queue.then(job, job);
    this.queue = next.catch(() => {});
    return next;
  }

  async start() {
    if (this.proc && !this.proc.killed) return;
    const chrome = findChrome();
    if (!chrome) throw new Error("Chrome for Testing was not found. Install it with: npx @puppeteer/browsers install chrome@stable --path ~/.cache/puppeteer — or set STYLELIFT_CHROME to its path.");
    const dist = findDist();
    if (!dist) throw new Error("The built StyleLift extension was not found. Run `npm run build` in the StyleLift folder, or set STYLELIFT_DIST.");
    this.profile = mkdtempSync(join(tmpdir(), "stylelift-mcp-"));
    this.dl = join(this.profile, "downloads");
    mkdirSync(join(this.profile, "Default"), { recursive: true });
    mkdirSync(this.dl, { recursive: true });
    writeFileSync(join(this.profile, "Default", "Preferences"), JSON.stringify({ download: { default_directory: this.dl, prompt_for_download: false, directory_upgrade: true } }));
    this.port = 9600 + Math.floor(Math.random() * 300);
    log(`starting ${chrome.split("/").pop()} with ${dist}`);
    this.proc = spawn(chrome, [
      `--remote-debugging-port=${this.port}`, `--user-data-dir=${this.profile}`, `--load-extension=${dist}`, `--disable-extensions-except=${dist}`,
      "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling",
      "--no-first-run", "--no-default-browser-check", "--window-size=1440,960",
    ], { stdio: "ignore" });
    const json = async (p, m = "GET") => (await fetch(`http://127.0.0.1:${this.port}${p}`, { method: m })).json();
    this.json = json;
    for (let i = 0; i < 150; i++) { try { await json("/json/version"); break; } catch { await sleep(200); } }
    for (let i = 0; i < 100 && !this.extId; i++) {
      for (const w of (await json("/json/list")).filter((t) => t.type === "service_worker" && /^chrome-extension:\/\/[a-p]{32}\//.test(t.url))) {
        const c = cdp(w.webSocketDebuggerUrl);
        await c.ready;
        const r = await c.send("Runtime.evaluate", { expression: "chrome.runtime.getManifest().name", returnByValue: true }).catch(() => null);
        if (r?.result?.value === "StyleLift") { this.extId = w.url.split("/")[2]; this.sw = c; break; }
        c.close();
      }
      if (!this.extId) await sleep(200);
    }
    if (!this.extId) { await this.stop(); throw new Error("StyleLift did not load in Chrome for Testing."); }
    const account = savedAccount(); // (each run is a new browser profile: it signs in as the account kept here)
    if (account) await this.sw.send("Runtime.evaluate", { expression: `chrome.storage.local.set({ aiAccount: ${JSON.stringify(account)} })`, awaitPromise: true }).catch(() => {});
    log(`StyleLift ${this.extId} ready`);
  }

  async stop() {
    clearTimeout(this.idle);
    try { this.sw?.close(); } catch {}
    try { this.proc?.kill("SIGKILL"); } catch {}
    this.proc = null;
    this.extId = null;
    const p = this.profile;
    if (p) setTimeout(() => rmSync(p, { recursive: true, force: true }), 1500);
  }

  touch() {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => { log("idle: closing the browser"); this.stop(); }, this.idleMs);
  }

  /** Opens the page and StyleLift's panel on it; `work(panel)` does the clicking. */
  async withPage(url, work) {
    await this.start();
    this.touch();
    const site = await this.json(`/json/new?${encodeURIComponent(url)}`, "PUT");
    let panelT = null, panel = null;
    try {
      // the page laid out at 1440 × 900, the size the copies are made for
      try { const st = cdp(site.webSocketDebuggerUrl); await st.ready; await st.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }); setTimeout(() => st.close(), 3600000); } catch {}
      if (url !== "about:blank") await sleep(9000); // load, fonts, the site's own entrance
      if (this.prepare) {
        const pg = cdp(site.webSocketDebuggerUrl);
        await pg.ready;
        await pg.send("Runtime.evaluate", { expression: this.prepare, awaitPromise: true }).catch((e) => log("prepare failed:", e.message));
        pg.close();
        await sleep(800);
      }
      await this.sw.send("Runtime.evaluate", { expression: `chrome.tabs.create({ url: chrome.runtime.getURL("src/panel/index.html"), active: false })`, awaitPromise: true });
      const want = `chrome-extension://${this.extId}/src/panel/index.html`;
      for (let i = 0; i < 50 && !panelT; i++) { panelT = (await this.json("/json/list")).find((t) => t.url === want); if (!panelT) await sleep(200); }
      if (!panelT) throw new Error("StyleLift's panel did not open.");
      panel = cdp(panelT.webSocketDebuggerUrl);
      await panel.ready;
      const ev = async (expression, ms = 300000) => {
        const r = await panel.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, ms);
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || "panel script failed");
        return r.result.value;
      };
      const activate = async () => { await fetch(`http://127.0.0.1:${this.port}/json/activate/${site.id}`); await sleep(300); };
      const click = (t) => ev(`(() => { const b = [...document.querySelectorAll("button")].find((b) => b.textContent.trim().startsWith(${JSON.stringify(t)})); if (!b) throw new Error("no button " + ${JSON.stringify(t)} + " (the panel shows: " + [...document.querySelectorAll("button")].filter((b) => b.offsetParent).map((b) => b.textContent.trim()).filter(Boolean).slice(0, 12).join(" | ") + "; status: " + (document.querySelector("#status")?.textContent || "").trim() + ")"); b.click(); return true; })()`);
      const status = async () => ({ text: await ev(`document.querySelector("#status").textContent`), error: await ev(`document.querySelector("#status").classList.contains("error")`) });
      await activate();
      for (let i = 0; i < 40; i++) { if (await ev(`!!document.querySelector("#source-btn")`)) break; await sleep(300); }
      return await work({ ev, click, status, activate, panelLog: () => ev(`document.querySelector(".src-log") ? document.querySelector(".src-log").textContent : ""`).catch(() => "") });
    } finally {
      try { panel?.close(); } catch {}
      for (const t of [site, panelT]) if (t) await fetch(`http://127.0.0.1:${this.port}/json/close/${t.id}`).catch(() => {});
      this.touch();
    }
  }

  jobDir(url, kind) {
    const host = new URL(url).hostname.replace(/^www\./, "");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const d = join(this.outRoot, host, `${stamp}-${kind}`);
    mkdirSync(d, { recursive: true });
    return d;
  }

  /** Clicks scope → button, waits for the panel to say it is done and for the download; moves it to `dir`. */
  async exportWith(url, scope, fmt, { pages, timeoutMs = 25 * 60000, dir } = {}) {
    return this.withPage(url, async ({ ev, click, status, activate, panelLog }) => {
      // the source view opens once the panel has found the page's tab (slower on some pages): click again if it hasn't
      const hasScope = () => ev(`[...document.querySelectorAll("button")].some((b) => b.textContent.trim().startsWith(${JSON.stringify(scope)}))`);
      for (let i = 0; i < 40 && !(await hasScope()); i++) {
        if (i % 10 === 0) { await activate(); await ev(`(document.querySelector("#source-btn").click(), true)`); }
        await sleep(500);
      }
      await click(scope);
      await sleep(300);
      if (pages) await ev(`(() => { const i = document.querySelectorAll(".src-opts input[type=number]")[0]; if (!i) return false; i.value = "${Number(pages)}"; i.dispatchEvent(new Event("change")); i.dispatchEvent(new Event("input")); return true; })()`);
      await activate();
      await ev(`(document.querySelector("#status").textContent = "", true)`);
      const before = new Set(readdirSync(this.dl));
      const t0 = Date.now();
      await click(fmt.label);
      let st = { text: "", error: false };
      while (Date.now() - t0 < timeoutMs) {
        st = await status();
        if (fmt.done.test(st.text) || st.error || LOCKED.test(st.text)) break;
        await sleep(1000);
      }
      if (LOCKED.test(st.text)) return { ok: false, files: [], status: `${st.text.trim()} The user can sign in to an account on Pro or Team by running this in a terminal: node ${join(here, "sign-in.mjs")} (then try again), or export as html. Plans: https://stylelift.org/pricing`, seconds: Math.round((Date.now() - t0) / 1000), log: "" };
      // the download (Chrome writes a hidden temp file while saving)
      let files = [];
      const t1 = Date.now();
      while (Date.now() - t1 < 180000) {
        const all = readdirSync(this.dl);
        files = all.filter((f) => !before.has(f) && !f.endsWith(".crdownload") && !f.startsWith("."));
        if (files.length && !all.some((f) => f.endsWith(".crdownload") || f.startsWith(".com.google."))) break;
        if (st.error) break;
        await sleep(500);
      }
      const out = [];
      for (const f of files) {
        const to = join(dir, f);
        renameSync(join(this.dl, f), to);
        out.push(to);
      }
      const ok = out.length > 0 && fmt.done.test(st.text);
      return { ok, files: out, status: st.text.trim(), seconds: Math.round((Date.now() - t0) / 1000), log: ok ? "" : (await panelLog()).split("\n").map((x) => x.trim()).filter(Boolean).slice(-8).join("\n") };
    });
  }

  exportPage(url, format) {
    const fmt = PAGE_FORMATS[format];
    if (!fmt) throw new Error(`Unknown format ${format}`);
    return this.run(async () => {
      const dir = this.jobDir(url, format);
      const r = await this.exportWith(url, "This page", fmt, { dir });
      return { ...r, dir, ...unpack(r.files, dir) };
    });
  }

  exportSite(url, format, pages = 6) {
    const fmt = SITE_FORMATS[format];
    if (!fmt) throw new Error(`Unknown format ${format}`);
    return this.run(async () => {
      const dir = this.jobDir(url, format);
      const r = await this.exportWith(url, "Whole site", fmt, { dir, pages, timeoutMs: 90 * 60000 });
      return { ...r, dir, ...unpack(r.files, dir) };
    });
  }

  /** Sign in with a code sent by email (sign-in.mjs; not a tool, so emails and codes never pass through an assistant or its logs): without `code` it's sent, with it this computer keeps the account. */
  signIn(email, code) {
    return this.run(() =>
      this.withPage("about:blank", async ({ ev }) => {
        const args = [email, code].filter(Boolean).map((x) => JSON.stringify(x)).join(", ");
        const r = JSON.parse(await ev(`window.__stylelift.${code ? "signIn" : "sendCode"}(${args}).then((r) => JSON.stringify({ ok: r || true }), (e) => JSON.stringify({ error: e.message }))`));
        if (r.error) throw new Error(r.error);
        if (!code) return { sent: true };
        mkdirSync(dirname(accountFile()), { recursive: true, mode: 0o700 });
        writeFileSync(accountFile(), JSON.stringify(r.ok.account), { mode: 0o600 });
        return { paid: r.ok.paid };
      }),
    );
  }

  /** "Extract from page", then the text of a page tab: DESIGN.md, Tailwind v4, CSS variables or design tokens. */
  designText(url, tab = "design") {
    return this.run(() =>
      this.withPage(url, async ({ ev, status }) => {
        await ev(`(document.querySelector("#extract-btn").click(), true)`);
        const t0 = Date.now();
        let st = { text: "" };
        while (Date.now() - t0 < 120000) {
          st = await status();
          if (/^Extracted/i.test(st.text) || st.error) break;
          await sleep(500);
        }
        if (st.error || !/^Extracted/i.test(st.text)) throw new Error(`Couldn't read the page: ${st.text || "no answer"}`);
        return await ev(`window.__stylelift ? window.__stylelift.text(${JSON.stringify(tab)}) : ""`);
      }),
    );
  }
}

/** A .zip is unpacked next to itself (the files are what an assistant works with). */
function unpack(files, dir) {
  const zip = files.find((f) => f.endsWith(".zip"));
  if (!zip) return { folder: null, entries: [] };
  const folder = join(dir, "project");
  mkdirSync(folder, { recursive: true });
  try { execFileSync("unzip", ["-oq", zip, "-d", folder]); } catch { return { folder: null, entries: [] }; }
  const entries = [];
  const walk = (d, rel = "") => {
    for (const f of readdirSync(d)) {
      if (entries.length >= 400) return;
      const p = join(d, f), r = rel ? `${rel}/${f}` : f;
      if (statSync(p).isDirectory()) walk(p, r);
      else entries.push(r);
    }
  };
  walk(folder);
  return { folder, entries };
}
