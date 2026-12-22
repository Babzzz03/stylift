// Makes a StyleLift kit from a page: StyleLift's own extension (driven in Chrome for Testing, like the MCP server)
// captures it and exports every format, reads its design system, and a video and a poster are recorded from the
// HTML export. What it writes is what the kits gallery serves (web/kits.mjs); the credit goes in kit.json by hand.
//
//   node scripts/make-kit.mjs <url> <out folder> [--formats html,react,nextjs,elementor,figma] [--prepare file.js]
//                             [--seconds 22] [--skip-exports] [--skip-video] [--video-only]
//
// Only for pages whose owners allow it: your own, or a template whose licence lets you share changed copies
// (MIT, Apache 2.0, CC BY). Credit the authors in kit.json.
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { StyleLift } from "../mcp-server/driver.mjs";

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const named = new Set(["--formats", "--prepare", "--seconds"]);
const [url, outArg] = args.filter((a, i) => !a.startsWith("--") && !named.has(args[i - 1]));
if (!url || !outArg) { console.error("usage: node scripts/make-kit.mjs <url> <out folder> [--formats html,react,nextjs,elementor,figma] [--prepare file.js]"); process.exit(1); }
const out = resolve(outArg);
mkdirSync(out, { recursive: true });
const formats = (flag("--formats") || "html,react,nextjs,elementor,figma").split(",").map((f) => f.trim()).filter(Boolean);
const prepare = flag("--prepare") ? readFileSync(flag("--prepare"), "utf8") : "";
const SECONDS = Number(flag("--seconds") || 22);
const log = (...a) => console.log(`[kit ${new Date().toISOString().slice(11, 19)}]`, ...a);

// where each format lands in the kit
const NAMES = { html: "html.zip", react: "react.zip", nextjs: "nextjs.zip", elementor: "wordpress-elementor.json", figma: "figma.zip" };
const timesFile = join(out, "made.json");
const made = existsSync(timesFile) ? JSON.parse(readFileSync(timesFile, "utf8")) : { url, exports: {}, design: {} };

const sl = new StyleLift({ outRoot: join(out, ".work"), prepare });
try {
  if (!args.includes("--skip-exports") && !args.includes("--video-only")) {
    for (const f of formats) {
      if (!NAMES[f]) { log(`skipping unknown format ${f}`); continue; }
      log(`exporting ${f}…`);
      const r = await sl.exportPage(url, f);
      const file = r.files.find((p) => !p.endsWith(".crdownload"));
      if (!r.ok || !file) { log(`  ✗ ${f}: ${r.status || "no file"}\n${r.log || ""}`); continue; }
      copyFileSync(file, join(out, NAMES[f]));
      made.exports[f] = { file: NAMES[f], seconds: r.seconds, bytes: statSync(file).size, status: r.status };
      log(`  ✓ ${f} in ${r.seconds} s (${(statSync(file).size / 1e6).toFixed(1)} MB): ${r.status}`);
      writeFileSync(timesFile, JSON.stringify(made, null, 2));
    }
    // the design system, in the four forms the panel shows
    for (const [tab, name] of [["design", "DESIGN.md"], ["tokens", "design-tokens.json"], ["tailwind", "tailwind-theme.css"], ["cssvars", "variables.css"]]) {
      log(`reading the design system (${tab})…`);
      const t0 = Date.now();
      try {
        const text = await sl.designText(url, tab);
        if (text) { writeFileSync(join(out, name), text); made.design[tab] = { file: name, seconds: Math.round((Date.now() - t0) / 1000) }; log(`  ✓ ${name}`); }
      } catch (e) { log(`  ✗ ${tab}: ${e.message}`); }
      writeFileSync(timesFile, JSON.stringify(made, null, 2));
    }
  }
} finally {
  await sl.stop?.();
}

// ── a video and a poster, recorded from the HTML export (what the kit gives you, not the original site) ──
if (!args.includes("--skip-video") && existsSync(join(out, "html.zip"))) {
  const site = mkdtempSync(join(tmpdir(), "sl-kit-site-"));
  execFileSync("unzip", ["-oq", join(out, "html.zip"), "-d", site]);
  // the project may sit in one folder inside the zip
  let root = site;
  const top = readdirSync(site).filter((f) => !f.startsWith("."));
  if (!existsSync(join(site, "index.html")) && top.length === 1 && statSync(join(site, top[0])).isDirectory()) root = join(site, top[0]);
  const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif", ".gif": "image/gif", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".mp4": "video/mp4", ".webm": "video/webm" };
  const srv = createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (p.endsWith("/")) p += "index.html";
    const f = join(root, p);
    if (!f.startsWith(root) || !existsSync(f) || statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "content-type": TYPES[extname(f).toLowerCase()] || "application/octet-stream" });
    res.end(readFileSync(f));
  }).listen(0);
  const port = srv.address().port;
  const W = 1280, H = 800;
  const prof = mkdtempSync(join(tmpdir(), "sl-kit-chrome-"));
  const dbg = 9600 + Math.floor(Math.random() * 300);
  const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ["--headless=new", `--remote-debugging-port=${dbg}`, `--user-data-dir=${prof}`, `--window-size=${W},${H}`, "--hide-scrollbars", "--no-first-run", "--autoplay-policy=no-user-gesture-required", "about:blank"], { stdio: "ignore" });
  try {
    let list = null;
    for (let i = 0; i < 100 && !list; i++) { try { list = await (await fetch(`http://127.0.0.1:${dbg}/json/list`)).json(); } catch { await sleep(200); } }
    const page = list.find((t) => t.type === "page");
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r) => ws.addEventListener("open", r, { once: true }));
    let id = 0;
    const pend = new Map();
    const frames = [];
    ws.addEventListener("message", (e) => {
      const m = JSON.parse(e.data);
      if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); }
      if (m.method === "Page.screencastFrame") {
        frames.push({ data: m.params.data, t: m.params.metadata.timestamp });
        ws.send(JSON.stringify({ id: ++id, method: "Page.screencastFrameAck", params: { sessionId: m.params.sessionId } }));
      }
    });
    const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    const ev = (expression) => send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }).then((r) => r?.result?.value);
    await send("Page.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
    await send("Page.navigate", { url: `http://127.0.0.1:${port}/` });
    await sleep(4500);
    const shot = await send("Page.captureScreenshot", { format: "jpeg", quality: 86 });
    writeFileSync(join(out, "poster.jpg"), Buffer.from(shot.data, "base64"));
    log("  ✓ poster.jpg");
    await send("Page.startScreencast", { format: "jpeg", quality: 82, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
    await sleep(1500);
    // scroll smoothly to the bottom over SECONDS, by the clock (a busy page answers slower, so counting steps would
    // stretch the video: Shadcn's marquee made one 94 s long)
    const total = await ev("Math.max(0, document.documentElement.scrollHeight - innerHeight)");
    const dur = SECONDS * 1000 * 0.85, t0 = Date.now();
    for (;;) {
      const k = Math.min(1, (Date.now() - t0) / dur), ease = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      await ev(`window.scrollTo(0, ${Math.round(total * ease)})`);
      if (k >= 1) break;
      await sleep(1000 / 30);
    }
    await sleep(1500);
    await send("Page.stopScreencast");
    // frames → video at a steady 30 fps (each frame held until the next one came)
    const work = mkdtempSync(join(tmpdir(), "sl-kit-frames-"));
    const lines = [];
    frames.forEach((f, i) => {
      const name = join(work, `f${String(i).padStart(5, "0")}.jpg`);
      writeFileSync(name, Buffer.from(f.data, "base64"));
      const next = frames[i + 1]?.t ?? f.t + 1 / 30;
      lines.push(`file '${name}'`, `duration ${Math.max(1 / 60, next - f.t).toFixed(4)}`);
    });
    lines.push(`file '${join(work, `f${String(frames.length - 1).padStart(5, "0")}.jpg`)}'`);
    writeFileSync(join(work, "list.txt"), lines.join("\n"));
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", join(work, "list.txt"), "-vf", "fps=30,scale=1280:-2,format=yuv420p", "-c:v", "libx264", "-preset", "slow", "-crf", "27", "-movflags", "+faststart", "-an", join(out, "preview.mp4")]);
    rmSync(work, { recursive: true, force: true });
    made.video = { file: "preview.mp4", seconds: SECONDS, frames: frames.length, bytes: statSync(join(out, "preview.mp4")).size };
    writeFileSync(timesFile, JSON.stringify(made, null, 2));
    log(`  ✓ preview.mp4 (${frames.length} frames, ${(made.video.bytes / 1e6).toFixed(1)} MB)`);
  } finally {
    chrome.kill("SIGKILL");
    srv.close();
    rmSync(prof, { recursive: true, force: true });
    rmSync(site, { recursive: true, force: true });
  }
}
rmSync(join(out, ".work"), { recursive: true, force: true });
log("done:", out);
process.exit(0);
