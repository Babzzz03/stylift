// The website draft, end to end: the server started, its landing page, the guards (private / local addresses, other
// schemes), the token never served, and one live capture through the demo (uses one Browserless session).
//   node web/verify.mjs [--no-live]
import { spawn, spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { settings } from "./browserless.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, failed = 0;
const ok = (c, m) => { if (c) passed++; else failed++; console.log(`  ${c ? "✓" : "✗"} ${m}`); };
const port = 8790 + Math.floor(Math.random() * 100);
const srv = spawn(process.execPath, [join(here, "server.mjs"), "--port", String(port)], { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, MONGODB_URI: "", PAYSTACK_TEST_SECRET_KEY: "", PAYSTACK_LIVE_SECRET_KEY: "", STYLELIFT_DEMO_PER_HOUR: "3" } });
const base = `http://127.0.0.1:${port}`;
try {
  for (let i = 0; i < 50; i++) { try { await fetch(base + "/"); break; } catch { await sleep(200); } }
  const home = await (await fetch(base + "/")).text();
  // the billing routes answer once and the server stays up (a second answer used to crash it: ERR_HTTP_HEADERS_SENT)
  { const st = await fetch(base + "/api/billing/status"), body = await st.json().catch(() => null);
    const hook = await fetch(base + "/api/paystack/webhook", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    const sub = await fetch(base + "/api/billing/subscription");
    const alive = await fetch(base + "/healthz").then((r) => r.status, () => 0);
    ok(st.status === 200 && body?.enabled === false && hook.status === 404 && sub.status === 200 && alive === 200, `billing routes answer once and the server stays up (${st.status}, ${hook.status}, ${sub.status}, health ${alive})`); }
  ok(/Try it free/.test(home) && /only pages you own or have permission/i.test(home), "the landing page is served, with the demo and the responsible-use note");
  const token = settings().token;
  ok(!token || !home.includes(token), "the Browserless token is not in the page");
  // the page's own files: the film (with ranges, for Safari and phones), its poster, the mark; nothing outside the folder
  const film = await fetch(base + "/assets/demo.mp4"), part = await fetch(base + "/assets/demo.mp4", { headers: { range: "bytes=0-1023" } });
  const partLen = (await part.arrayBuffer()).byteLength, filmLen = (await film.arrayBuffer()).byteLength;
  ok(film.status === 200 && film.headers.get("content-type") === "video/mp4" && filmLen > 100000 && part.status === 206 && partLen === 1024 && /^bytes 0-1023\/\d+$/.test(part.headers.get("content-range") || ""), `the demo film is served, in parts too (${film.status}, ${part.status} ${part.headers.get("content-range")})`);
  const poster = await fetch(base + "/assets/demo-poster.jpg"), mark = await fetch(base + "/assets/mark.png");
  const escape = await fetch(base + "/assets/..%2Fserver.mjs"), env = await fetch(base + "/assets/.env.local"), bad = await fetch(base + "/assets/demo.mp4", { headers: { range: "bytes=99999999-" } });
  ok(poster.status === 200 && mark.status === 200 && /png/.test(mark.headers.get("content-type") || "") && escape.status === 404 && env.status === 404 && bad.status === 416, `poster and mark served; other files and bad ranges refused (${escape.status}, ${env.status}, ${bad.status})`);
  { const m = /src="\/assets\/site\.js\?v=([0-9a-f]{10})"/.exec(home); const pinned = m ? await fetch(base + "/assets/site.js?v=" + m[1]) : null, plain = await fetch(base + "/assets/site.js");
    ok(!!m && /immutable/.test(pinned.headers.get("cache-control") || "") && /max-age=300/.test(plain.headers.get("cache-control") || ""), `the site's files are linked with a fingerprint and kept long; without one they're checked again soon (${m ? m[1] : "no fingerprint"})`); }
  ok(/src="\/assets\/demo\.mp4(\?v=[0-9a-f]+)?"/.test(home) && /\bmuted\b/.test(home) && /playsinline/.test(home), "the hero plays the film, muted and inline");
  // every page: served in the layout, its own title, nothing left unfilled, and every link on it leads somewhere
  const { readdirSync, statSync, mkdtempSync, existsSync, rmSync, readFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const walk = (d, pre = "") => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n), pre + n + "/") : n.endsWith(".html") ? [pre + n.slice(0, -5)] : []));
  const pages = walk(join(here, "site", "pages")).filter((r) => r !== "404").map((r) => (r === "index" ? "/" : "/" + r));
  const unfit = [], links = new Set();
  for (const p of pages) {
    const r = await fetch(base + p), h = await r.text();
    const shown = h.replace(/<!--[\s\S]*?-->|<(pre|code|script|style)\b[\s\S]*?<\/\1>|<[^>]+>/g, " ");
    // (a dashboard page, "layout": "app" in its first line, has the dashboard's sidebar instead of the site's header and footer)
    const app = /"layout":\s*"app"/.test(readFileSync(join(here, "site", "pages", (p === "/" ? "index" : p.slice(1)) + ".html"), "utf8").split("\n")[0]);
    const framed = app ? /class="app"/.test(h) && /class="side"/.test(h) && !/class="foot"/.test(h) : /class="nav"/.test(h) && /class="foot"/.test(h);
    if (r.status !== 200 || !/<title>[^<]+StyleLift|<title>StyleLift/.test(h) || /\{\{[\w:-]+\}\}/.test(h) || !framed || !/script-src 'self'/.test(r.headers.get("content-security-policy") || "")) unfit.push(`${p} (${r.status})`);
    if (/[—–]/.test(shown)) unfit.push(`${p} (a dash in the copy)`);
    if (!/<svg class="i i-/.test(h)) unfit.push(`${p} (no icons)`);
    for (const m of h.matchAll(/href="(\/[^"#?]*)/g)) links.add(m[1]);
  }
  ok(!unfit.length, `all ${pages.length} pages are served in the layout, titled, filled in and protected${unfit.length ? " — not: " + unfit.join(", ") : ""}`);
  const dead = [];
  for (const l of links) { const r = await fetch(base + l); if (r.status !== 200) dead.push(`${l} (${r.status})`); }
  ok(!dead.length, `every link between the pages works (${links.size} checked)${dead.length ? " — broken: " + dead.join(", ") : ""}`);
  // the plans: one shared block, so both pages sell the same thing at the same price; the prices never carry
  // data-year, which site.js fills with this year (Pro once cost "2026")
  const plansOf = (h) => /<div class="plans[\s\S]*?(?=<div class="assure)/.exec(h)?.[0].trim() || "";
  const onHome = plansOf(home), onPricing = plansOf(await (await fetch(base + "/pricing")).text());
  const amounts = [...onPricing.matchAll(/<b data-price-monthly="[^"]+" data-price-yearly="[^"]+" data-monthly="([^"]+)" data-yearly="([^"]+)">([^<]+)<\/b>/g)].map((m) => m.slice(1));
  ok(onHome && onHome === onPricing && amounts.length === 2 && amounts.every(([month, , shown]) => month === shown) && !/data-year[=\s>]/.test(onPricing), `home and pricing show the same plans and prices (${amounts.map(([month, year]) => `${month} a month or ${year} a year`).join("; ")})`);
  // the Exports section: each format's tab opens its own window, and every picture and script it needs is served
  const xs = /<section[^>]*id="exports"[\s\S]*?(?=<section|<\/main>)/.exec(home)?.[0] || "";
  const opens = [...xs.matchAll(/role="tab"[^>]*aria-controls="([^"]+)"|aria-controls="([^"]+)"[^>]*role="tab"/g)].map((m) => m[1] || m[2]);
  const lost = [];
  for (const m of xs.matchAll(/src="(\/assets\/[^"]+)"/g)) if ((await fetch(base + m[1])).status !== 200) lost.push(m[1]);
  ok(opens.length === 5 && opens.every((id) => xs.includes(`id="${id}"`)) && /src="\/assets\/exports\.js(\?v=[0-9a-f]+)?"/.test(xs) && !lost.length, `the Exports section's ${opens.length} tabs each open their own window, and all its files are served${lost.length ? " (missing: " + lost.join(", ") + ")" : ""}`);
  const miss = await fetch(base + "/no-such-page"), missHtml = await miss.text();
  ok(miss.status === 404 && /didn't make the lift/.test(missHtml), "an unknown address gets the 404 page, with a 404 status");
  const out = mkdtempSync(join(tmpdir(), "sl-web-static-"));
  const st = spawnSync(process.execPath, [join(here, "server.mjs"), "--static", out], { encoding: "utf8" });
  ok(st.status === 0 && existsSync(join(out, "index.html")) && existsSync(join(out, "pricing", "index.html")) && existsSync(join(out, "blog", "how-we-measure", "index.html")) && existsSync(join(out, "404.html")) && existsSync(join(out, "assets", "site.css")), "the site exports as plain files for any static host");
  rmSync(out, { recursive: true, force: true });
  const post = (url) => fetch(base + "/api/capture", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url }) });
  const local = await post("http://localhost:3000/admin"), priv = await post("http://192.168.1.1/"), js = await post("javascript:alert(1)"), loop = await post("http://127.0.0.1:" + port + "/");
  ok([local, priv, js, loop].every((r) => r.status === 400), `local, private and non-web addresses are refused (${[local, priv, js, loop].map((r) => r.status).join(", ")})`);
  if (!process.argv.includes("--no-live") && token) {
    const r = await post("https://luxevaro.framer.website/");
    const { id } = await r.json();
    let s = null;
    for (let i = 0; i < 120; i++) { await sleep(2000); s = await (await fetch(`${base}/api/job/${id}`)).json(); if (s.state === "done" || s.state === "failed") break; }
    ok(r.status === 202 && s?.state === "done" && s.stats?.images > 0, `a public page is captured in the cloud browser (${s?.message || s?.error})`);
    const pv = await fetch(`${base}/preview/${id}`);
    const pvHtml = await pv.text();
    ok(/sandbox/.test(pv.headers.get("content-security-policy") || "") && /<html/i.test(pvHtml) && !/<script(?![^>]*type="(application\/ld\+json|framer\/appear)")/i.test(pvHtml.replace(/<script[^>]*data-sl-[^>]*>[\s\S]*?<\/script>/gi, "")), "its preview is the copy, served sandboxed without the site's scripts");
    const dl = await fetch(`${base}/download/${id}`);
    ok(/attachment; filename="luxevaro\.framer\.website\.html"/.test(dl.headers.get("content-disposition") || ""), "…and downloads as an HTML file");
  } else console.log("  (live capture skipped)");
} catch (e) {
  failed++;
  console.log("  ✗ ERROR", e instanceof Error ? e.message : e);
} finally {
  srv.kill();
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
