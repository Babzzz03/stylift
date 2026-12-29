// npm run cards [-- capture-lovable blog/website-to-figma …]: a 1200x630 share card for every public page of the
// website, the picture a link shows when it's shared (Slack, X, LinkedIn, iMessage, search results).
//
// Each card is drawn from the page's own first line (its title and description), on the site's dark hero art, with
// the StyleLift logo, the section it's in (Guide, Blog, Docs…) and, on guides and comparisons, the logo of the tool the
// page is about. It's rendered in headless Chrome and saved as web/site/assets/share/<route>.jpg ("home.jpg",
// "blog-website-to-figma.jpg"). A page uses its card as soon as the file exists (web/server.mjs), unless its first line
// names an "image" of its own; web/verify-seo.mjs fails while a public page has no card.
//
// Run it after adding a page or changing a title. With routes, only those cards are drawn. A page's first line can say
// "card": "other words" to put something other than its title on the card, and "card_line" for the line under it (else
// as much of its description as fits whole). Needs Google Chrome (CHROME=path to
// use another build).
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SITE = join(ROOT, "web", "site");
const OUT = join(SITE, "assets", "share");
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const only = process.argv.slice(2).filter((a) => !a.startsWith("-"));

// the tool a page is about, drawn above the StyleLift mark with an arrow from it into StyleLift (assets/brands/<name>.svg,
// in white); ">name" puts it below instead, for pages about sending work from StyleLift into that tool
const BRANDS = {
  "capture-lovable": "lovable", "capture-v0": "v0", "capture-bolt": "bolt", "capture-replit": "replit",
  "capture-framer": "framer", "capture-webflow": "webflow", "figma-to-react": "figma",
  "blog/website-to-figma": ">figma", "docs/figma": ">figma", "docs/wordpress": ">wordpress",
};
const KICKER = (route) =>
  route.startsWith("docs/") || route === "docs" ? "Docs"
  : route.startsWith("blog/") ? "Blog"
  : route.startsWith("stylelift-vs-") ? "Comparison"
  : /^(capture-|figma-to-)/.test(route) ? "Guide"
  : "";

/** Every public page: its route and first line ("noindex" pages and dashboards have no card). */
function pages() {
  const dir = join(SITE, "pages"), list = [];
  const walk = (sub) => {
    for (const f of readdirSync(join(dir, sub), { withFileTypes: true })) {
      if (f.isDirectory()) { if (!sub) walk(f.name); continue; }
      if (!f.name.endsWith(".html")) continue;
      const route = (sub ? sub + "/" : "") + f.name.replace(/\.html$/, "");
      const first = readFileSync(join(dir, sub, f.name), "utf8").split("\n")[0];
      const m = /^<!--\s*(\{[\s\S]*?\})\s*-->/.exec(first);
      const meta = m ? JSON.parse(m[1]) : {};
      if (/noindex/i.test(meta.robots || "") || meta.layout === "app") continue;
      list.push({ route: route === "index" ? "" : route, meta });
    }
  };
  walk("");
  return list.sort((a, b) => a.route.localeCompare(b.route));
}
export const cardName = (route) => (route || "home").replace(/\//g, "-") + ".jpg";

const b64 = (f) => readFileSync(f).toString("base64");
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const words = (meta, route) => {
  if (meta.card) return meta.card;
  const t = String(meta.title || "StyleLift");
  if (!route) return t.replace(/^StyleLift\s*\|\s*/, "");
  return t.replace(/\s*\|\s*StyleLift( Docs)?\s*$/, "");
};
function brandSvg(name) {
  const f = join(SITE, "assets", "brands", name + ".svg");
  if (!existsSync(f)) return "";
  return readFileSync(f, "utf8").replace(/<title>[\s\S]*?<\/title>/g, "").replace(/<!--[\s\S]*?-->/g, "")
    .replace(/^<svg\b[^>]*?>/, (tag) => tag.replace(/\s+(class|width|height|role|fill)="[^"]*"/g, "").replace(/^<svg/, '<svg fill="#fff"'));
}

const FONTS = `
@font-face { font-family: Geist; src: url(data:font/woff2;base64,${b64(join(SITE, "assets/fonts/geist.woff2"))}) format("woff2"); font-weight: 300 800; }
@font-face { font-family: "Geist Mono"; src: url(data:font/woff2;base64,${b64(join(SITE, "assets/fonts/geist-mono.woff2"))}) format("woff2"); font-weight: 400 600; }`;
const ART = `data:image/webp;base64,${b64(join(SITE, "assets/img/hero-glow-dark.webp"))}`;
const LOGO = `data:image/png;base64,${b64(join(SITE, "assets/stylelift-logo-white.png"))}`;
const MARK = `data:image/png;base64,${b64(join(SITE, "assets/mark.png"))}`;

function cardHtml({ route, meta }) {
  const kicker = KICKER(route), into = String(BRANDS[route] || "").startsWith(">");
  const brand = BRANDS[route] && brandSvg(BRANDS[route].replace(/^>/, ""));
  const tiles = [`<div class="tile">${brand}</div>`, `<div class="tile"><img src="${MARK}" alt=""></div>`];
  if (into) tiles.reverse();
  return `<!doctype html><html><head><meta charset="utf-8"><style>${FONTS}
* { box-sizing: border-box; margin: 0; }
html, body { width: 1200px; height: 630px; overflow: hidden; background: #000; }
.card { position: relative; width: 1200px; height: 630px; overflow: hidden; font-family: Geist, sans-serif; color: #fff;
  background: #000; }
.art { position: absolute; width: 2000px; right: -200px; bottom: -260px; }
.shade { position: absolute; inset: 0; background: linear-gradient(90deg, #000 0%, rgba(0, 0, 0, .97) 42%, rgba(0, 0, 0, .6) 62%, rgba(0, 0, 0, .1) 86%); }
.grid { position: absolute; inset: 0; opacity: .5;
  background-image: linear-gradient(rgba(255, 255, 255, .045) 1px, transparent 1px), linear-gradient(90deg, rgba(255, 255, 255, .045) 1px, transparent 1px);
  background-size: 60px 60px; -webkit-mask-image: radial-gradient(800px 500px at 20% 30%, #000, transparent 75%); }
.top { position: absolute; left: 80px; right: 80px; top: 64px; display: flex; align-items: center; gap: 18px; }
.logo { height: 44px; }
.kicker { padding: 8px 16px; border-radius: 999px; font: 500 19px/1 Geist; color: rgba(255, 255, 255, .82);
  background: rgba(255, 255, 255, .07); border: 1px solid rgba(255, 255, 255, .14); box-shadow: inset 0 1px 0 rgba(255, 255, 255, .08); }
.text { position: absolute; left: 80px; top: 170px; width: ${brand ? 700 : 820}px; }
h1 { font-weight: 600; letter-spacing: -.025em; line-height: 1.06; text-wrap: balance; }
p { margin-top: 26px; max-width: 700px; font-size: 27px; line-height: 1.42; color: rgba(255, 255, 255, .62); text-wrap: pretty; }
.foot { position: absolute; left: 80px; bottom: 58px; font: 500 20px/1 "Geist Mono", monospace; color: rgba(255, 255, 255, .45); letter-spacing: .01em; }
.pair { position: absolute; right: 86px; top: 210px; display: flex; flex-direction: column; align-items: center; gap: 22px; }
.tile { width: 132px; height: 132px; border-radius: 34px; display: grid; place-items: center;
  background: linear-gradient(180deg, rgba(255, 255, 255, .12), rgba(255, 255, 255, .04)); border: 1px solid rgba(255, 255, 255, .18);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .16), 0 30px 60px -20px rgba(0, 0, 0, .7); backdrop-filter: blur(14px); }
.tile svg { width: 62px; height: 62px; }
.tile img { width: 74px; height: 74px; }
.arrow { width: 30px; height: 30px; color: rgba(255, 255, 255, .55); }
</style></head><body><div class="card">
<img class="art" src="${ART}" alt="">
<div class="shade"></div><div class="grid"></div>
<div class="top"><img class="logo" src="${LOGO}" alt="">${kicker ? `<span class="kicker">${kicker}</span>` : ""}</div>
<div class="text"><h1>${esc(words(meta, route))}</h1>${meta.card_line || meta.description ? `<p data-full="${esc(meta.card_line || meta.description)}"></p>` : ""}</div>
<div class="foot">stylelift.org</div>
${brand ? `<div class="pair">${tiles[0]}<svg class="arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M19 12l-7 7-7-7"/></svg>${tiles[1]}</div>` : ""}
</div><script>
// the biggest title that fits in three lines (a short one stays big), then as much of the description as fits whole
// in what's left: all of it, else its first sentence or the words before a colon, else none. Never cut off with "…".
window.fit = () => {
  const h = document.querySelector("h1"), p = document.querySelector("p");
  let size = h.textContent.length < 18 ? 92 : 72;
  h.style.fontSize = size + "px";
  const lines = (el, lh) => Math.round(el.getBoundingClientRect().height / lh);
  while (lines(h, size * 1.06) > 3 && size > 40) { size -= 2; h.style.fontSize = size + "px"; }
  if (!p) return;
  const room = lines(h, size * 1.06) > 2 ? 1 : 2, full = p.dataset.full;
  const tries = [full, full.split(/(?<=[.!?])\\s/)[0], full.split(/:\\s/)[0]].map((t) => t.trim().replace(/[,;:]$/, ""));
  const pick = tries.find((t) => { p.textContent = /[.!?]$/.test(t) ? t : t + "."; return lines(p, 27 * 1.42) <= room; });
  if (pick) p.textContent = /[.!?]$/.test(pick) ? pick : pick + "."; else p.remove();
};
</script></body></html>`;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function main() {
  if (!existsSync(CHROME)) throw new Error("Google Chrome not found: set CHROME to its path");
  const list = pages().filter((p) => !only.length || only.includes(p.route) || (only.includes("home") && !p.route));
  if (!list.length) throw new Error("no such page: " + only.join(", "));
  mkdirSync(OUT, { recursive: true });
  const tmp = mkdtempSync(join(tmpdir(), "sl-cards-"));
  const port = 9300 + Math.floor(Math.random() * 400);
  const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${join(tmp, "profile")}`, "--hide-scrollbars", "--force-color-profile=srgb", "about:blank"], { stdio: "ignore" });
  try {
    let tab;
    for (let i = 0; i < 100 && !tab; i++) { try { tab = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json(); } catch { await sleep(150); } }
    if (!tab) throw new Error("Chrome didn't start");
    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    let id = 0; const pending = new Map();
    ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
    await new Promise((r) => ws.addEventListener("open", r));
    const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    await send("Page.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 630, deviceScaleFactor: 1, mobile: false });
    for (const p of list) {
      const f = join(tmp, "card.html");
      writeFileSync(f, cardHtml(p));
      await send("Page.navigate", { url: "file://" + f });
      await sleep(300);
      await send("Runtime.evaluate", { expression: "Promise.all([document.fonts.ready, ...[...document.images].map(i => i.decode().catch(() => 0))]).then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))", awaitPromise: true });
      // the fonts are in: fit the words with their real widths
      await send("Runtime.evaluate", { expression: "fit()" });
      const shot = await send("Page.captureScreenshot", { format: "jpeg", quality: 86, clip: { x: 0, y: 0, width: 1200, height: 630, scale: 1 } });
      const name = cardName(p.route);
      writeFileSync(join(OUT, name), Buffer.from(shot.result.data, "base64"));
      console.log("  " + name);
    }
    ws.close();
    console.log(`${list.length} card${list.length === 1 ? "" : "s"} in web/site/assets/share`);
  } finally {
    chrome.kill();
    await sleep(300);
    rmSync(tmp, { recursive: true, force: true });
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e.message || e); process.exit(1); });
