// Copy to Figma: the in-page converter (public/figma-paste.js, built by scripts/build-figma-paste.mjs) run on a real
// page in Chrome, its clipboard text decoded back (the format Figma reads on paste) and checked: frame size, layers,
// editable texts with the page's words, pictures; and the clipboard write the extension makes (a user gesture from
// the debugger, the tab focused). Real pasting into Figma is checked by hand.
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, extname, normalize } from "node:path";
import { parseClipboardHtml, decodeFigmaData } from "@figit/fig-kiwi";

if (!existsSync("public/figma-paste.js") || statSync("public/figma-paste.js").mtimeMs < statSync("src/figma-paste/entry.ts").mtimeMs) execFileSync("node", ["scripts/build-figma-paste.mjs"], { stdio: "inherit" });
const BUNDLE = readFileSync("public/figma-paste.js", "utf8");
const ROOT = "web/site";
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf" };
const server = createServer((req, res) => {
  const p = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^(\.\.[/\\])+/, "");
  try {
    const body = readFileSync(join(ROOT, p));
    res.writeHead(200, { "content-type": TYPES[extname(p)] || "application/octet-stream", "access-control-allow-origin": "*" });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
}).listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
const base = `http://127.0.0.1:${server.address().port}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const prof = mkdtempSync(join(tmpdir(), "sl-figpaste-"));
const port = 9600 + Math.floor(Math.random() * 300);
const ch = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, "--hide-scrollbars", "--mute-audio", "about:blank"], { stdio: "ignore" });
let failed = 0;
const ok = (cond, msg) => { console.log(`  ${cond ? "✓" : "✗"} ${msg}`); if (!cond) failed++; };
const done = (code) => { ch.kill(); server.close(); try { rmSync(prof, { recursive: true, force: true }); } catch {} process.exit(code); };
setTimeout(() => { console.log("timeout"); done(2); }, 240000);
for (let i = 0; i < 100; i++) { try { await fetch(`http://127.0.0.1:${port}/json/version`); break; } catch { await sleep(150); } }
const tab = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json();
const ws = new WebSocket(tab.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
await new Promise((r) => ws.addEventListener("open", r));
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expression, extra = {}) => {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, ...extra });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
  return r.result?.result?.value;
};
await send("Page.enable");

for (const [w, h] of [[1440, 900], [390, 844]]) {
  console.log(`Lumi at ${w} px`);
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: w < 700 });
  await send("Page.navigate", { url: `${base}/assets/demo/lumi.html` });
  await sleep(1500);
  await ev("document.fonts.ready.then(() => true)");
  const t0 = Date.now();
  await ev(BUNDLE + "\n;true");
  const st = await ev(`window.__slFigmaPaste.convert({ name: "Lumi" })`);
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  const html = await ev("window.__slFigmaPaste.html()");
  ok(/\(figmeta\)/.test(html) && /\(figma\)/.test(html), `clipboard text in Figma's paste format (${(html.length / 1048576).toFixed(2)} MB, ${secs} s)`);
  const { fig } = parseClipboardHtml(html);
  const msg = decodeFigmaData(fig).message;
  const nodes = msg.nodeChanges || [];
  const frame = nodes.find((n) => n.type === "FRAME" && n.name === "Lumi");
  ok(frame && Math.round(frame.size.x) === w, `one frame "Lumi", ${frame ? Math.round(frame.size.x) + " × " + Math.round(frame.size.y) : "missing"} px`);
  const texts = nodes.filter((n) => n.type === "TEXT").map((n) => n.textData?.characters || "");
  ok(texts.length > 20, `${texts.length} editable texts, ${nodes.length} layers in all (${st.autoLayout} Auto Layout, ${st.vectors} vectors, ${st.pictures} pictures)`);
  ok(texts.some((t) => /Money that/.test(t)) && texts.some((t) => /travels/.test(t)), "the headline's words are there as text");
  ok((msg.blobs || []).length > 0, `${(msg.blobs || []).length} data blobs carried (glyph outlines, vectors, pictures)`);
  ok(st.fontsFromPage.length > 0, `text laid out with the page's own fonts: ${st.fontsFromPage.join(", ") || "none"}${st.fontsFromLibrary.length ? ` (library: ${st.fontsFromLibrary.join(", ")})` : ""}`);
}

// font names Figma has: system keywords, a site's nickname for a Google font and a paid font it can't name are swapped
console.log("Font names");
await send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: `${base}/assets/demo/lumi.html` });
await sleep(1200);
await ev(`(() => { document.open(); document.write(\`<!doctype html><style>@font-face { font-family: geistNumbers; src: url(/assets/fonts/geist.woff2) format("woff2"); }
  body { margin: 40px; } p { font-size: 28px; margin: 0 0 16px; }</style>
  <p style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif">System font text</p>
  <p style="font-family: geistNumbers, sans-serif">Nickname font text</p>
  <p style="font-family: soehneMono, ui-monospace, monospace">Paid mono text</p>
  <p style="font-family: 'Instrument Serif', serif">Google font text</p>\`); document.close(); return true; })()`);
await sleep(1500);
await ev("document.fonts.ready.then(() => true)");
await ev(BUNDLE + "\n;true");
const fst = await ev(`window.__slFigmaPaste.convert({ name: "Fonts" })`);
const fnodes = decodeFigmaData(parseClipboardHtml(await ev("window.__slFigmaPaste.html()")).fig).message.nodeChanges || [];
const fontOf = (s) => fnodes.find((n) => n.type === "TEXT" && (n.textData?.characters || "").includes(s))?.fontName?.family || "none";
const got = ["System font text", "Nickname font text", "Paid mono text", "Google font text"].map(fontOf);
ok(got.join("|") === "Inter|Geist|Roboto Mono|Instrument Serif", `fonts named for Figma: ${got.join(", ")} (swapped: ${fst.fontsSwapped.map(([a, b]) => a + " → " + b).join(", ")})`);

// the clipboard write the extension makes: the tab in front and focused, the call carrying a user gesture
console.log("Clipboard");
await send("Emulation.setFocusEmulationEnabled", { enabled: true });
const wrote = await ev("window.__slFigmaPaste.write()", { userGesture: true });
ok(wrote === true, "written with a user gesture from the debugger");
await send("Browser.grantPermissions", { permissions: ["clipboardReadWrite"], origin: base }).catch(() => {});
const back = await ev(`navigator.clipboard.read().then(async (items) => { const it = items[0]; return it && it.types.includes("text/html") ? (await (await it.getType("text/html")).text()).slice(0, 4000) : ""; }, (e) => "read failed: " + e.message)`, { userGesture: true });
ok(/\(figmeta\)/.test(back), "the clipboard holds Figma's paste data" + (/\(figmeta\)/.test(back) ? "" : ` (${back.slice(0, 80)})`));

console.log(failed ? `${failed} failed` : "all passed");
done(failed ? 1 : 0);
