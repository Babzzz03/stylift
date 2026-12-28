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
// parts the converter can't draw (each must reach Figma as a picture), and fonts named by their files
const SYS_FONT = "/System/Library/Fonts/Supplemental/Chalkduster.ttf"; // (a font that isn't a Google font, on every Mac)
const svgPic = (fill) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='10' height='10'><rect width='10' height='10' fill='${fill}'/></svg>`)}")`;
const PICTURES = `<!doctype html><meta charset="utf-8"><style>
  @font-face { font-family: Ppgeistmono; src: url(/assets/fonts/geist-mono.woff2) format("woff2"); }
  @font-face { font-family: Weirdchalk; src: url(/sys-font.ttf); }
  @font-face { font-family: Ppchalktest; src: url(/fonts/63cdbd56993f007a925cb11c_PPChalkTest-Book.ttf); }
  /* one font in a file per alphabet, Cyrillic listed first (as Framer and Google Fonts serve Inter) */
  @font-face { font-family: Splitchalk; src: url(/split/cyrillic.ttf); unicode-range: U+0400-045F, U+0490-0491; }
  @font-face { font-family: Splitchalk; src: url(/split/latin.ttf); unicode-range: U+0000-00FF, U+0131, U+2000-206F; }
  .split { font: 24px Splitchalk, serif; }
  .wiped { font: 24px Ppchalktest, serif; }
  body { margin: 0; font: 16px/1.4 Ppgeistmono, monospace; }
  .row { display: flex; gap: 24px; padding: 24px; align-items: flex-start; }
  #cv { width: 200px; height: 120px; }
  #fr { width: 300px; height: 150px; }
  #bg { width: 240px; height: 100px; background: ${svgPic("rgb(18,107,255)")} center / cover; color: white; }
  #ps { position: relative; width: 180px; height: 60px; padding: 8px; }
  #ps::before { content: ""; position: absolute; inset: 0; background: rgb(255,140,0); border-radius: 12px; }
  #ps span { position: relative; }
  #tall { width: 200px; height: 1500px; background: linear-gradient(rgb(230,30,30), rgb(230,30,30)) top / 100% 50% no-repeat, ${svgPic("rgb(0,170,80)")} center / cover; }
  .chalk { font: 24px Weirdchalk, serif; }
</style>
<div class="row"><canvas id="cv" width="200" height="120"></canvas><iframe id="fr" srcdoc="<body style='margin:0;background:rgb(0,170,80)'></body>"></iframe><div id="bg">Over the picture</div></div>
<div class="row"><div id="ps"><span>Pseudo box</span></div><svg id="ic" width="48" height="48"><defs><symbol id="sq" viewBox="0 0 10 10"><rect width="10" height="10" fill="rgb(140,60,220)"/></symbol></defs><use href="#sq" width="48" height="48"/></svg><p class="chalk">Chalk words</p><p class="wiped">Wiped words</p><p>Mono words</p></div>
<div class="row"><p style="font-weight: 600">Mono bold words</p><p class="split">Split words</p><p style="font: 600 20px Inter, sans-serif">Inter semibold words</p><p style="font: 800 20px Inter, sans-serif">Inter extrabold words</p></div>
<div class="row"><div id="tall"></div><img id="big" width="200" height="150" alt=""></div>
<!-- masks: a picture fading out at its foot, a decoration fading out to the right, and words under a mask (stay text) -->
<div class="row"><img id="mimg" width="220" height="110" alt="" src="data:image/svg+xml,${encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' width='220' height='110'><rect width='220' height='110' fill='rgb(230,30,30)'/></svg>")}" style="-webkit-mask-image: linear-gradient(180deg, #000 30%, transparent 100%); mask-image: linear-gradient(180deg, #000 30%, transparent 100%)">
<div id="mdiv" style="width: 260px; height: 90px; background: rgb(20,160,200); -webkit-mask-image: linear-gradient(90deg, #000 40%, transparent); mask-image: linear-gradient(90deg, #000 40%, transparent)"></div>
<p style="-webkit-mask-image: linear-gradient(90deg, #000 50%, transparent); mask-image: linear-gradient(90deg, #000 50%, transparent)">Masked words</p></div>
<!-- scroll tracks: a section pinned while the page scrolls 2,200 px past it, and GSAP's spacer the same; a sticky
     sidebar beside long content is not one -->
<section id="track" style="height: 2600px"><div style="position: sticky; top: 0; height: 400px; background: rgb(40,40,60); color: white">Pinned words</div><div style="height: 300px"></div></section>
<p>After the track</p>
<div class="pin-spacer" id="spacer" style="padding: 0 0 1500px; height: 1800px; box-sizing: border-box"><div style="height: 300px; background: rgb(60,40,40); color: white">Spacer words</div></div>
<p>After the spacer</p>
<div style="display: flex; gap: 20px"><aside style="position: sticky; top: 0; height: 100px; align-self: flex-start">Side words</aside><div style="height: 1200px">Long words</div></div>
<p>After the sidebar</p>
<!-- an entrance held at its first frame (invisible, blurred) the way the copy's runtime holds one until it scrolls into
     view, and held again whenever it is below the screen; and an FAQ in <details> -->
<style>@keyframes sl-in-test { from { opacity: 0; filter: blur(12px); transform: translateY(40px); } } #held { animation: sl-in-test 1.5s ease both; }</style>
<p id="held">Held words</p>
<details><summary>Closed question</summary><p>Closed answer</p></details>
<details open><summary>Open question</summary><p>Open answer</p></details>
<script>{
  const held = document.getElementById("held");
  const anim = () => held.getAnimations().find((a) => a.animationName === "sl-in-test");
  const hold = () => { const a = anim(); if (a) { a.pause(); a.currentTime = 0; } };
  hold();
  addEventListener("scroll", () => { const a = anim(); if (!a) return; if (held.getBoundingClientRect().top > innerHeight) hold(); else if (a.playState !== "running" && a.playState !== "finished") a.play(); });
}</script>
<script>const c = document.getElementById("cv").getContext("2d"); c.fillStyle = "rgb(230,30,30)"; c.fillRect(0, 0, 200, 120);
  // a big WebP photo shown small (as most sites serve them)
  const p = document.createElement("canvas"); p.width = 2000; p.height = 1500; const q = p.getContext("2d");
  const g = q.createLinearGradient(0, 0, 2000, 1500); g.addColorStop(0, "rgb(20,90,200)"); g.addColorStop(1, "rgb(240,180,40)"); q.fillStyle = g; q.fillRect(0, 0, 2000, 1500);
  for (let i = 0; i < 4000; i++) { q.fillStyle = "hsl(" + (i * 37 % 360) + ",70%,50%)"; q.fillRect((i * 7919) % 2000, (i * 104729) % 1500, 9, 9); }
  document.getElementById("big").src = p.toDataURL("image/webp", 0.92);</script>`;
// the same font with every name in it wiped (as some sites ship theirs), under a Webflow-style file name
const wiped = () => {
  const b = Buffer.from(readFileSync(SYS_FONT));
  for (let i = 0, n = b.readUInt16BE(4); i < n; i++) {
    const at = 12 + i * 16;
    if (b.toString("latin1", at, at + 4) !== "name") continue;
    const off = b.readUInt32BE(at + 8), len = b.readUInt32BE(at + 12);
    b.fill(0, off + b.readUInt16BE(off + 4), off + len);
  }
  return b;
};
const asked = [];
const server = createServer((req, res) => {
  const p = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^(\.\.[/\\])+/, "");
  asked.push(p);
  if (p.startsWith("/split/") && existsSync(SYS_FONT)) return void res.writeHead(200, { "content-type": "font/ttf" }).end(readFileSync(SYS_FONT));
  if (p === "/fixture-pictures.html") return void res.writeHead(200, { "content-type": TYPES[".html"] }).end(PICTURES);
  if (p === "/sys-font.ttf" && existsSync(SYS_FONT)) return void res.writeHead(200, { "content-type": "font/ttf" }).end(readFileSync(SYS_FONT));
  if (p === "/fonts/63cdbd56993f007a925cb11c_PPChalkTest-Book.ttf" && existsSync(SYS_FONT)) return void res.writeHead(200, { "content-type": "font/ttf" }).end(wiped());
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

// parts the converter can't draw, photographed the way the extension does it (panel/figma-export.ts photographParts)
console.log("Pictures of what the converter can't draw");
await send("Emulation.setDeviceMetricsOverride", { width: 1000, height: 800, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: `${base}/fixture-pictures.html` });
await sleep(1500);
await ev("document.fonts.ready.then(() => true)");
await ev(BUNDLE + "\n;true");
const boxes = await ev("window.__slFigmaPaste.findShots()");
await send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
for (const box of boxes) {
  await ev(`window.__slFigmaPaste.shoot(${box.i})`);
  const parts = [];
  for (let from = 0; from < box.h && parts.length < 12; ) {
    const sl = await ev(`window.__slFigmaPaste.slice(${box.i}, ${from})`);
    if (!sl) break;
    const shot = await send("Page.captureScreenshot", { format: "png", clip: { x: sl.x, y: sl.y, width: sl.w, height: sl.h, scale: box.scale }, captureBeyondViewport: false });
    parts.push({ ex: sl.ex, ey: sl.ey, data: shot.result.data });
    if (sl.ey + sl.h <= from) break;
    from = sl.ey + sl.h;
  }
  await ev(`window.__slFigmaPaste.give(${box.i}, ${JSON.stringify(parts)}, ${box.scale})`);
}
await ev("window.__slFigmaPaste.shoot(-1)");
await send("Emulation.setDefaultBackgroundColorOverride", {});
const pst = await ev(`window.__slFigmaPaste.convert({ name: "Pictures" })`);
const pmsg = decodeFigmaData(parseClipboardHtml(await ev("window.__slFigmaPaste.html()")).fig).message;
const pnodes = pmsg.nodeChanges || [];
ok(boxes.length === 8 && pst.shots === 8, `8 parts photographed and given to their layers (found ${boxes.length}, given ${pst.shots})`);
// a picture's colour at a point, read back from the paste's own bytes
const pixel = async (bytes, x, y) => ev(`(async () => { const b = await createImageBitmap(new Blob([Uint8Array.from(atob(${JSON.stringify(Buffer.from(bytes).toString("base64"))}), (c) => c.charCodeAt(0))], { type: "image/png" })); const c = new OffscreenCanvas(b.width, b.height).getContext("2d"); c.drawImage(b, 0, 0); return [...c.getImageData(${x} * b.width, ${y} * b.height, 1, 1).data].slice(0, 3); })()`);
const near = (a, b) => a && a.every((v, k) => Math.abs(v - b[k]) < 40);
const alpha = async (bytes, x, y) => ev(`(async () => { const b = await createImageBitmap(new Blob([Uint8Array.from(atob(${JSON.stringify(Buffer.from(bytes).toString("base64"))}), (c) => c.charCodeAt(0))])); const c = new OffscreenCanvas(b.width, b.height).getContext("2d"); c.drawImage(b, 0, 0); return c.getImageData(Math.min(b.width - 1, ${x} * b.width), Math.min(b.height - 1, ${y} * b.height), 1, 1).data[3]; })()`);
for (const [what, w, h, solid, faded] of [
  ["a picture with a mask fading it out", 220, 110, [0.5, 0.1], [0.5, 0.97]],
  ["a decoration seen through a mask", 260, 90, [0.1, 0.5], [0.97, 0.5]],
]) {
  const node = pnodes.find((n) => Math.round(n.size?.x) === w && Math.round(n.size?.y) === h && (n.fillPaints || []).some((f) => f.type === "IMAGE"));
  const fill = node?.fillPaints.find((f) => f.type === "IMAGE");
  const bytes = fill && pmsg.blobs[fill.image.dataBlob]?.bytes;
  const a = bytes ? [await alpha(bytes, ...solid), await alpha(bytes, ...faded)] : null;
  ok(a && a[0] > 200 && a[1] < 70, `${what}: its picture fades as on the page (${a ? `opacity ${a[0]} → ${a[1]} of 255` : "no picture"})`);
}
ok(pnodes.some((n) => n.type === "TEXT" && (n.textData?.characters || "").includes("Masked words")), "words under a mask stay text");
for (const [what, w, h, points] of [
  ["canvas", 200, 120, [[0.5, 0.5, [230, 30, 30]]]],
  ["embedded page (iframe)", 304, 154, [[0.5, 0.5, [0, 170, 80]]]],
  ["CSS background picture", 240, 100, [[0.5, 0.15, [18, 107, 255]]]],
  ["::before decoration", 196, 76, [[0.5, 0.9, [255, 140, 0]]]],
  ["SVG icon drawn with <use>", 48, 48, [[0.5, 0.5, [140, 60, 220]]]],
  ["part taller than the window (slices joined)", 200, 1500, [[0.5, 0.05, [230, 30, 30]], [0.5, 0.95, [0, 170, 80]]]],
]) {
  const node = pnodes.find((n) => Math.round(n.size?.x) === w && Math.round(n.size?.y) === h && (n.fillPaints || []).some((f) => f.type === "IMAGE"));
  const fill = node?.fillPaints.find((f) => f.type === "IMAGE");
  const bytes = fill && pmsg.blobs[fill.image.dataBlob]?.bytes;
  const got = [];
  for (const [x, y] of points) got.push(bytes ? await pixel(bytes, x, y) : null);
  ok(points.every((p, k) => near(got[k], p[2])), `${what}: a ${w} × ${h} picture layer${bytes ? ` (${got.map((c) => c && `rgb(${c.join(",")})`).join(", ")})` : " missing"}`);
}
{
  // the photo: at no more than twice the size it's shown, a JPEG (Figma doesn't take WebP; at full size it was a big PNG)
  const node = pnodes.find((n) => n.type === "ROUNDED_RECTANGLE" && Math.round(n.size?.x) === 200 && Math.round(n.size?.y) === 150);
  const fill = node?.fillPaints?.find((f) => f.type === "IMAGE");
  const bytes = fill && pmsg.blobs[fill.image.dataBlob]?.bytes;
  const dims = bytes ? await ev(`createImageBitmap(new Blob([Uint8Array.from(atob(${JSON.stringify(Buffer.from(bytes).toString("base64"))}), (c) => c.charCodeAt(0))])).then((b) => [b.width, b.height])`) : null;
  ok(bytes && bytes[0] === 0xff && bytes[1] === 0xd8 && dims[0] <= 400 && dims[1] <= 300, `a 2000 × 1500 WebP photo shown at 200 × 150 goes as a ${dims ? dims.join(" × ") : "missing"} ${bytes ? (bytes[0] === 0xff ? "JPEG" : "PNG") : ""} (${bytes ? Math.round(bytes.length / 1024) : 0} KB)`);
}
{
  // scroll tracks collapsed in the paste (the page itself as it was afterwards)
  const key = (g) => `${g.sessionID}:${g.localID}`;
  const byId = new Map(pnodes.map((n) => [key(n.guid), n]));
  const top = (n) => { let y = 0; for (let p = n; p; p = p.parentIndex ? byId.get(key(p.parentIndex.guid)) : null) y += p.transform?.m12 || 0; return Math.round(y); };
  const at = (s) => { const n = pnodes.find((x) => x.type === "TEXT" && (x.textData?.characters || "").includes(s)); return n ? top(n) : NaN; };
  const gap = (a, b) => at(b) - at(a);
  ok(gap("Pinned words", "After the track") > 380 && gap("Pinned words", "After the track") < 800, `a pinned section's scroll track is only as tall as the section (${gap("Pinned words", "After the track")} px to what follows, was 2,600)`);
  ok(gap("Spacer words", "After the spacer") > 280 && gap("Spacer words", "After the spacer") < 500, `GSAP's pin-spacer too (${gap("Spacer words", "After the spacer")} px, was 1,800)`);
  ok(gap("Side words", "After the sidebar") > 1180, `a sticky sidebar beside long content is left as it is (${gap("Side words", "After the sidebar")} px)`);
  const back = await ev(`[document.getElementById("track").getBoundingClientRect().height, document.getElementById("spacer").getBoundingClientRect().height]`);
  ok(back[0] === 2600 && back[1] === 1800, `the page itself is as it was afterwards (${back.join(", ")})`);
}
{
  // every entrance at its end (the layers), closed answers left out
  const key = (g) => `${g.sessionID}:${g.localID}`;
  const byId = new Map(pnodes.map((n) => [key(n.guid), n]));
  const held = pnodes.find((n) => n.type === "TEXT" && (n.textData?.characters || "").includes("Held words"));
  let op = 1, blur = false;
  for (let p = held; p; p = p.parentIndex ? byId.get(key(p.parentIndex.guid)) : null) { op *= p.opacity ?? 1; if ((p.effects || []).some((e) => /BLUR/.test(e.type) && e.visible !== false && e.radius > 0.5)) blur = true; }
  ok(held && op > 0.99 && !blur, `an entrance held at its first frame arrives finished (opacity ${op.toFixed(2)}${blur ? ", blurred" : ""})`);
  const has = (s) => pnodes.some((n) => n.type === "TEXT" && (n.textData?.characters || "").includes(s));
  ok(has("Closed question") && !has("Closed answer") && has("Open question") && has("Open answer"), "a closed <details> shows only its summary; an open one all of it");
}
const ptexts = pnodes.filter((n) => n.type === "TEXT").map((n) => n.textData?.characters || "");
{
  const lost = ["Over the picture", "Pseudo box"].filter((w) => !ptexts.some((t) => t.includes(w)));
  ok(!lost.length, `words over a picture stay editable text${lost.length ? ` (missing: ${lost.join(", ")}; texts: ${ptexts.slice(0, 12).map((t) => JSON.stringify(t.slice(0, 20))).join(" ")})` : ""}`);
}
ok(!pnodes.some((n) => n.type === "TEXT" && /^\s*$/.test(n.textData?.characters || "x")), "no empty text layers");
const pfont = (s) => pnodes.find((n) => n.type === "TEXT" && (n.textData?.characters || "").includes(s))?.fontName?.family || "none";
ok(pfont("Mono words") === "Geist Mono", `a page font named by its file: Ppgeistmono → ${pfont("Mono words")}`);
{
  // Figma spells Inter's weights with a space ("Semi Bold"): any other name is a missing font, and nothing shows
  const t = (s) => pnodes.find((n) => n.type === "TEXT" && (n.textData?.characters || "").includes(s));
  const styles = (n) => [n?.fontName?.style, ...(n?.derivedTextData?.fontMetaData || []).map((m) => m.key?.style), ...(n?.textData?.styleOverrideTable || []).map((o) => o.fontName?.style)].filter(Boolean);
  const semi = t("Inter semibold"), extra = t("Inter extrabold"), mono = t("Mono bold");
  ok(semi?.fontName?.family === "Inter" && styles(semi).every((x) => x === "Semi Bold"), `Inter 600 as Figma names it: ${JSON.stringify(styles(semi))}`);
  ok(styles(extra).length && styles(extra).every((x) => x === "Extra Bold"), `Inter 800 as Figma names it: ${JSON.stringify(styles(extra))}`);
  ok(styles(mono).length && styles(mono).every((x) => x === "SemiBold"), `other families keep "SemiBold" (Geist Mono 600: ${JSON.stringify(styles(mono))})`);
  // text carries the shapes of its letters, so it shows even where Figma lacks the font
  const shaped = (n) => (n?.derivedTextData?.glyphs || []).filter((g) => (pmsg.blobs[g.commandsBlob]?.bytes?.length || 0) > 8).length;
  ok(shaped(semi) >= 15, `Inter text has the shapes of its letters (${shaped(semi)} of ${semi?.derivedTextData?.glyphs?.length || 0})`);
}
if (existsSync(SYS_FONT)) {
  const split = pnodes.find((n) => n.type === "TEXT" && (n.textData?.characters || "").includes("Split words"));
  const shapes = (split?.derivedTextData?.glyphs || []).filter((g) => (pmsg.blobs[g.commandsBlob]?.bytes?.length || 0) > 8).length;
  ok(asked.includes("/split/latin.ttf") && !asked.includes("/split/cyrillic.ttf") && shapes >= 9, `a font in a file per alphabet: the file with the page's letters is the one used (fetched: ${asked.filter((x) => x.startsWith("/split/")).join(", ") || "none"}; ${shapes} letters with shapes)`);
  ok(pfont("Chalk words") === "Chalkduster" && pst.fontsFromPage.includes("Chalkduster"), `a font Figma may not have, by its real name and laid out with the page's file: Weirdchalk → ${pfont("Chalk words")} (from the page: ${pst.fontsFromPage.join(", ")})`);
  ok(pfont("Wiped words") === "PP Chalk Test" && pst.fontsFromPage.includes("PP Chalk Test"), `a font whose names were wiped, by its file's name: Ppchalktest → ${pfont("Wiped words")}`);
}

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
