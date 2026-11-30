// Records a page — a live site, or an export folder served locally — scrolled along a fixed curve, for videos that
// show the live site and StyleLift's copy side by side: both recordings follow the same scroll position at the same
// moment (set every frame, not by the wheel, so a smooth-scroll library can't make them drift), and the pointer takes
// the same path. Real time (Chrome's screencast), so effects that play over time keep their speed.
//   node scripts/record-scroll.mjs <url | export folder> <out.mp4> [--plan "0:0,2:0,5:1800,7:1800,11:4600,…"] [--seconds 24]
//   (--plan: time in seconds : scroll position in px, eased between; --hover "x;y@t,…" points the pointer;
//   --hide-text "…": hides the fixed layer holding that text — a template marketplace's own preview widget, not the site)
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const [src, out] = args.filter((a, i) => !a.startsWith("--") && !["--plan", "--seconds", "--hover", "--width", "--height", "--hide-text"].includes(args[i - 1]));
const HIDE = flag("--hide-text");
if (!src || !out) { console.error("usage: node scripts/record-scroll.mjs <url | folder> <out.mp4> [--plan t:y,…] [--seconds N]"); process.exit(1); }
const W = Number(flag("--width") || 1440), H = Number(flag("--height") || 900);
const plan = (flag("--plan") || "0:0,2:0,6:1800,8:1800,12:4600,14:4600,18:7400,20:7400,24:9800").split(",").map((p) => p.split(":").map(Number));
const SECONDS = Number(flag("--seconds") || plan[plan.length - 1][0] + 1.5);
const hover = (flag("--hover") || "").split(",").filter(Boolean).map((p) => { const [xy, t] = p.split("@"); const [x, y] = xy.split(";").map(Number); return { x, y, t: Number(t) }; });
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const FFMPEG = existsSync("/usr/local/bin/ffmpeg") ? "/usr/local/bin/ffmpeg" : "ffmpeg";
setTimeout(() => { console.error("recording took too long — gave up"); process.exit(2); }, 8 * 60 * 1000).unref();

// the scroll position at time t: eased (smoothstep) between the plan's points
const yAt = (t) => {
  if (t <= plan[0][0]) return plan[0][1];
  for (let i = 1; i < plan.length; i++) {
    const [t1, y1] = plan[i], [t0, y0] = plan[i - 1];
    if (t <= t1) { const k = (t - t0) / Math.max(0.001, t1 - t0); const e = k * k * (3 - 2 * k); return y0 + (y1 - y0) * e; }
  }
  return plan[plan.length - 1][1];
};

const TYPES = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif", ".gif": "image/gif", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".mp4": "video/mp4", ".webm": "video/webm" };
let srv = null, url = src;
if (!/^https?:/.test(src)) {
  srv = createServer((q, res) => {
    let f = normalize(join(src, decodeURIComponent((q.url || "/").split("?")[0])));
    if (!f.startsWith(normalize(src))) { res.writeHead(403); return res.end(); }
    if (existsSync(f) && statSync(f).isDirectory()) f = join(f, "index.html");
    if (!existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "content-type": TYPES[extname(f).toLowerCase()] || "application/octet-stream" });
    res.end(readFileSync(f));
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${srv.address().port}/`;
}
const port = 9930 + Math.floor(Math.random() * 60);
const profile = mkdtempSync(join(tmpdir(), "sl-recs-"));
const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--no-first-run", `--window-size=${W},${H}`, "--hide-scrollbars", "--mute-audio", "--autoplay-policy=no-user-gesture-required"]);
const done = (c) => { try { chrome.kill("SIGKILL"); } catch {} srv?.close(); setTimeout(() => { rmSync(profile, { recursive: true, force: true }); process.exit(c); }, 500); };
for (let i = 0; i < 150; i++) { try { await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); break; } catch { await sleep(200); } }
const t = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json();
const ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let id = 0, recording = false;
const pending = new Map(), frames = [];
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === "Page.screencastFrame") {
    if (recording) frames.push({ data: m.params.data, ts: m.params.metadata.timestamp });
    ws.send(JSON.stringify({ id: ++id, method: "Page.screencastFrameAck", params: { sessionId: m.params.sessionId } }));
  }
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; const tm = setTimeout(() => { pending.delete(i); r({}); }, 20000); pending.set(i, (m) => { clearTimeout(tm); r(m); }); ws.send(JSON.stringify({ id: i, method, params })); });
await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url });
await sleep(8000); // load, fonts, the site's own entrance
if (HIDE) {
  // (it may show up later: watched for the whole recording)
  await send("Runtime.evaluate", { expression: `setInterval(() => { const hit = [...document.querySelectorAll("body *")].find((e) => e.children.length === 0 && (e.textContent || "").includes(${JSON.stringify(HIDE)})); for (let e = hit; e && e !== document.body; e = e.parentElement) if (getComputedStyle(e).position === "fixed") { e.style.setProperty("display", "none", "important"); break; } }, 150); 1` });
}
await send("Runtime.evaluate", { expression: "scrollTo(0, 0)" });
await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: Math.round(W * 0.8), y: Math.round(H * 0.85) });
await sleep(1500);
await send("Page.startScreencast", { format: "jpeg", quality: 82, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
recording = true;
const t0 = performance.now();
let hi = 0;
for (;;) {
  const el = (performance.now() - t0) / 1000;
  if (el > SECONDS) break;
  const y = Math.round(yAt(el));
  // (the page's own scroll handlers see a scroll event, as with a wheel)
  await send("Runtime.evaluate", { expression: `scrollTo(0, ${y}); dispatchEvent(new Event("scroll")); 1` });
  while (hi < hover.length && hover[hi].t <= el) { await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: hover[hi].x, y: hover[hi].y }); hi++; }
  await sleep(14);
}
recording = false;
await send("Page.stopScreencast");
if (frames.length < 2) { console.error("no frames captured"); done(1); }
const work = mkdtempSync(join(tmpdir(), "sl-recs-f-"));
let list = "";
frames.forEach((f, i) => {
  const name = `f${String(i).padStart(5, "0")}.jpg`;
  writeFileSync(join(work, name), Buffer.from(f.data, "base64"));
  const dur = i < frames.length - 1 ? Math.max(0.001, frames[i + 1].ts - f.ts) : 0.2;
  list += `file '${name}'\nduration ${dur.toFixed(4)}\n`;
});
list += `file 'f${String(frames.length - 1).padStart(5, "0")}.jpg'\n`;
writeFileSync(join(work, "list.txt"), list);
execFileSync(FFMPEG, ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", join(work, "list.txt"), "-vf", `fps=30,scale=${W}:-2,format=yuv420p`, "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-movflags", "+faststart", out]);
const secs = frames[frames.length - 1].ts - frames[0].ts;
console.log(`${out}: ${frames.length} frames over ${secs.toFixed(1)} s (${(frames.length / secs).toFixed(0)} fps)`);
rmSync(work, { recursive: true, force: true });
done(0);
