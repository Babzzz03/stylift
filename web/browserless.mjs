// StyleLift's engine run in a hosted browser (Browserless): a page captured on a server, with nothing installed — the
// base for the website version (paste a URL) and the Figma plugin's import from a URL. The token is read from the
// environment or the git-ignored .env.local; it never goes to a browser.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { captureExpression, figmaExpression, renderDesign, tokensExpression } from "./engine.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The settings in the git-ignored .env.local (the environment's own values win over them). */
export function localEnv() {
  const env = {};
  const f = join(root, ".env.local");
  if (existsSync(f)) for (const line of readFileSync(f, "utf8").split("\n")) { const m = /^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line); if (m) env[m[1]] = m[2]; }
  return env;
}
export function settings() {
  const env = localEnv();
  return { token: process.env.BROWSERLESS_TOKEN || env.BROWSERLESS_TOKEN || "", region: process.env.BROWSERLESS_REGION || env.BROWSERLESS_REGION || "production-sfo" };
}

/** A DevTools connection to a hosted browser (or, with `browser`, a Chrome on this computer), with sessions (one per page). */
async function connect({ token, region, sessionMs, browser = "" }) {
  if (!browser && !token) throw new Error("No Browserless token (set BROWSERLESS_TOKEN or .env.local).");
  const ws = new WebSocket(browser || `wss://${region}.browserless.io?token=${encodeURIComponent(token)}&timeout=${sessionMs}`);
  let id = 0;
  const pending = new Map(), listeners = [];
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(typeof e.data === "string" ? e.data : Buffer.from(e.data).toString());
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
    } else if (m.method) for (const l of listeners) l(m);
  });
  await new Promise((res, rej) => {
    ws.addEventListener("open", () => res());
    ws.addEventListener("error", () => rej(new Error(browser ? "Couldn't reach Chrome on this computer." : "Couldn't reach Browserless (token, region, plan limit, or a session longer than the plan allows?)")));
  });
  const closed = new Promise((r) => ws.addEventListener("close", () => r()));
  const send = (method, params = {}, sessionId, ms = 120000) =>
    new Promise((res, rej) => {
      const i = ++id;
      const t = setTimeout(() => { pending.delete(i); rej(new Error(`${method} timed out`)); }, ms);
      pending.set(i, { resolve: (v) => { clearTimeout(t); res(v); }, reject: (e) => { clearTimeout(t); rej(e); } });
      ws.send(JSON.stringify(sessionId ? { id: i, method, params, sessionId } : { id: i, method, params }));
    });
  return { send, on: (l) => listeners.push(l), close: () => { try { ws.close(); } catch {} }, closed };
}

/** A page's design system, read in a hosted browser and written as `as` (design-md, tailwind, css-variables, design-tokens). */
export async function designRemote(url, as = "design-md", opts = {}) {
  const r = await captureRemote(url, { ...opts, kind: "design", sessionMs: 60000 });
  return renderDesign(r.tokens, as);
}

/**
 * Opens `url` in a hosted browser at 1440 × 900 and runs StyleLift on it.
 * kind "html": the capture (the page as StyleLift copies it — styles, motion, pictures linked from the site);
 * kind "figma": the page measured as Figma layers (the snapshot StyleLift's Figma plugin builds).
 */
export async function captureRemote(url, { kind = "html", sessionMs = 120000, say = () => {}, shot = false, browser = "" } = {}) {
  if (!/^https?:\/\//i.test(url)) throw new Error("Only http(s) pages.");
  const t0 = Date.now();
  const b = await connect({ ...settings(), sessionMs, browser });
  let targetId = "";
  try {
    ({ targetId } = await b.send("Target.createTarget", { url: "about:blank" }));
    const { sessionId } = await b.send("Target.attachToTarget", { targetId, flatten: true });
    const s = (m, p, ms) => b.send(m, p, sessionId, ms);
    await s("Page.enable");
    await s("Runtime.enable");
    await s("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    if (kind === "figma") await s("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    const loaded = new Promise((r) => { b.on((m) => { if (m.sessionId === sessionId && m.method === "Page.loadEventFired") r(); }); setTimeout(r, 30000); });
    say("Opening the page…");
    const opened = await s("Page.navigate", { url });
    // (no connection, no such address: otherwise the browser's own error page would be read as if it were the site)
    if (opened?.errorText && opened.errorText !== "net::ERR_ABORTED") throw new Error(`The page couldn't be opened (${opened.errorText.replace(/^net::/, "")}).`);
    await loaded;
    await sleep(kind === "figma" ? 4000 : 5000); // fonts, the site's own entrance
    say(kind === "figma" ? "Measuring the page as Figma layers…" : kind === "design" ? "Reading its design system…" : "Capturing the page…");
    const expression = kind === "figma" ? await figmaExpression() : kind === "design" ? await tokensExpression() : await captureExpression({});
    const r = await s("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, timeout: sessionMs - 15000 }, sessionMs);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split("\n")[0] || "the capture failed in the page");
    const out = JSON.parse(r.result.value);
    // canvases the walker couldn't read (drawn from a worker): pictured from the screen, the rest of the page hidden
    if (kind === "figma") for (const sh of out.shots || []) {
      try {
        await s("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
        await s("Runtime.evaluate", { expression: `(() => { const st = document.createElement("style"); st.id = "__sl_fig_shot"; st.textContent = 'html, body { background: transparent !important; } body * { visibility: hidden !important; } [data-sl-fig-shot="${sh.id}"] { visibility: visible !important; }'; document.documentElement.appendChild(st); return 1; })()` });
        await sleep(300);
        const d = (await s("Page.captureScreenshot", { format: "png", clip: { x: sh.x, y: sh.y, width: sh.w, height: sh.h, scale: 1 }, captureBeyondViewport: true }))?.data;
        await s("Runtime.evaluate", { expression: `(document.getElementById("__sl_fig_shot")?.remove(), 1)` });
        await s("Emulation.setDefaultBackgroundColorOverride", {});
        const im = out.images.find((i) => i.id === sh.id);
        if (im && d) im.url = "data:image/png;base64," + d;
      } catch {
        /* left as an empty picture */
      }
    }
    if (kind === "design") {
      // shot: the top of the page as a visitor first sees it (1440 × 900), for a design system's card in the kits gallery
      let picture = "";
      if (shot) {
        try {
          await s("Runtime.evaluate", { expression: "window.scrollTo(0, 0)" });
          await sleep(1200);
          // 1280 × 800 at quality 76: sharp on the card and the page, about a third of the bytes of a full-size shot
          picture = (await s("Page.captureScreenshot", { format: "jpeg", quality: 76, clip: { x: 0, y: 0, width: 1440, height: 900, scale: 1280 / 1440 } }))?.data || "";
        } catch { /* no picture */ }
      }
      // the site's icons (its favicon and touch icon), largest first: the credit shows the site's own mark
      const icons = shot ? ((await s("Runtime.evaluate", { expression: `JSON.stringify([...document.querySelectorAll('link[rel~="icon"], link[rel="apple-touch-icon"], link[rel="apple-touch-icon-precomposed"]')].map((l) => ({ href: l.href, size: parseInt(String(l.sizes && l.sizes.value || "").split("x")[0], 10) || (/apple/.test(l.rel) ? 180 : 32), type: l.type || "" })).filter((i) => /^https?:/.test(i.href)).sort((a, b) => b.size - a.size))`, returnByValue: true }).catch(() => null))?.result?.value || "[]") : "[]";
      return { kind, seconds: Math.round((Date.now() - t0) / 1000), tokens: out, ...(shot ? { shot: picture, icons: JSON.parse(icons) } : {}) };
    }
    return { kind, seconds: Math.round((Date.now() - t0) / 1000), ...(kind === "figma" ? { snapshot: out } : out) };
  } finally {
    // a Chrome of our own keeps running between pages: close the tab (the hosted one goes with the session)
    if (browser && targetId) await b.send("Target.closeTarget", { targetId }, undefined, 5000).catch(() => {});
    b.close();
  }
}
