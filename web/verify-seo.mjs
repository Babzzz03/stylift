// What search engines and AI assistants read (web/seo.mjs), on a server of its own: every page has its own absolute
// canonical address and share image, structured data that parses (articles only on blog posts, FAQ data that says
// exactly what the page's questions say), noindex where it belongs; robots.txt, sitemap.xml and llms.txt are made from
// the pages and every link in them works; duplicate addresses redirect to one; the static export writes the same files.
//   node web/verify-seo.mjs
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync, readdirSync, statSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { faqOf, headFor, llmsTxt, sitemapXml } from "./seo.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const SITE = "https://stylelift.org";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const ok = (c, m) => { if (!c) failed++; console.log(`  ${c ? "✓" : "✗"} ${m}`); };

// the pages, from the files: route "" is the home page
const PAGES = join(here, "site", "pages");
const routes = (dir = PAGES, pre = "") => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? routes(join(dir, n), pre + n + "/") : n.endsWith(".html") ? [pre + n.slice(0, -5)] : []));
const pages = routes().map((r) => {
  const src = readFileSync(join(PAGES, r + ".html"), "utf8");
  return { route: r === "index" ? "" : r, meta: JSON.parse(/^<!--\s*(\{[\s\S]*?\})\s*-->/.exec(src)[1]) };
});
const indexable = pages.filter(({ route, meta }) => route !== "404" && !/noindex/.test(meta.robots || ""));

const dir = mkdtempSync(join(tmpdir(), "sl-seo-"));
const port = 8700 + Math.floor(Math.random() * 90);
const server = spawn(process.execPath, [join(here, "server.mjs"), "--port", String(port)], {
  stdio: "ignore",
  env: { ...process.env, MONGODB_URI: "", RENDER: "", RESEND_API_KEY: "", STYLELIFT_DATA_DIR: dir, STYLELIFT_SITE_URL: SITE, INDEXNOW_KEY: "seo-test-key-0123456789" },
});
const base = `http://127.0.0.1:${port}`;
const done = (c) => { server.kill(); rmSync(dir, { recursive: true, force: true }); process.exit(c); };
setTimeout(() => { console.log("timeout"); done(2); }, 90000);
for (let i = 0; i < 80; i++) { try { await fetch(base + "/healthz"); break; } catch { await sleep(150); } }
const get = (path) => fetch(base + path, { redirect: "manual" });
const attr = (html, re) => (re.exec(html) || [])[1];
const graphOf = (html) => {
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  try { return blocks.length === 1 ? JSON.parse(blocks[0])["@graph"] : null; } catch { return null; }
};

// a JPEG's width and height, from its frame header
const jpegSize = (b) => {
  for (let i = 2; i + 9 < b.length; ) {
    if (b[i] !== 0xff) return [0, 0];
    const m = b[i + 1], len = b.readUInt16BE(i + 2);
    if (m >= 0xc0 && m <= 0xc3) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
    i += 2 + len;
  }
  return [0, 0];
};

console.log("Every page");
const seen = new Map();
for (const { route, meta } of pages) {
  const path = route ? "/" + route : "/";
  const r = await get(path);
  const html = await r.text();
  const want = SITE + path;
  const canonical = attr(html, /<link rel="canonical" href="([^"]*)"/);
  const problems = [];
  if (r.status !== (route === "404" ? 404 : 200)) problems.push(`status ${r.status}`);
  if (canonical !== want) problems.push(`canonical ${canonical}`);
  if (attr(html, /<meta property="og:url" content="([^"]*)"/) !== want) problems.push("og:url");
  for (const k of ["og:image", "twitter:image"]) if (!/^https:\/\//.test(attr(html, new RegExp(`(?:property|name)="${k}" content="([^"]*)"`)) || "")) problems.push(k + " not absolute");
  // a public page shares its own card (npm run cards), 1200x630, unless its first line names an image
  if (route !== "404" && !/noindex/.test(meta.robots || "") && !meta.image) {
    const og = attr(html, /<meta property="og:image" content="([^"]*)"/) || "";
    const card = SITE + "/assets/share/" + (route || "home").replace(/\//g, "-") + ".jpg?v=";
    if (!og.startsWith(card)) problems.push(`no share card (run npm run cards): ${og}`);
    else {
      const img = await get(og.slice(SITE.length));
      const [w, ht] = img.status === 200 ? jpegSize(Buffer.from(await img.arrayBuffer())) : [0, 0];
      if (w !== 1200 || ht !== 630) problems.push(`share card ${img.status} ${w}x${ht}`);
    }
    if (!html.includes('<meta property="og:image:width" content="1200">') || !/<meta property="og:image:alt" content="[^"]+">/.test(html)) problems.push("share card size or alt");
  }
  if ((html.match(/<h1\b/g) || []).length !== 1) problems.push("h1 count");
  if (/\{\{[\w:-]+\}\}/.test(html)) problems.push("unfilled " + html.match(/\{\{[\w:-]+\}\}/)[0]);
  const graph = graphOf(html);
  if (!graph) problems.push("JSON-LD missing or doesn't parse");
  else {
    const types = graph.map((n) => n["@type"]);
    const post = route.startsWith("blog/");
    if (post !== types.includes("BlogPosting")) problems.push(`BlogPosting ${post ? "missing" : "on a page that isn't a post"}`);
    if (!types.includes("Organization") || !types.includes("WebSite")) problems.push("Organization/WebSite");
    if (graph.some((n) => n.potentialAction)) problems.push("a SearchAction for a search page that doesn't exist");
    if (route && !graph.find((n) => n["@type"] === "BreadcrumbList")?.itemListElement?.every((c) => /^https:\/\/stylelift\.org\//.test(c.item))) problems.push("breadcrumb");
    const faq = graph.find((n) => n["@type"] === "FAQPage");
    const visible = faqOf(html);
    if (visible.length >= 2 && (!faq || faq.mainEntity.length !== visible.length || faq.mainEntity.some((q, i) => q.name !== visible[i].q))) problems.push("FAQ data doesn't match the questions on the page");
    if (visible.length < 2 && faq) problems.push("FAQ data without questions on the page");
  }
  if (/article:published_time/.test(html) !== (route.startsWith("blog/") && !!meta.published_time)) problems.push("article:* meta");
  const robots = attr(html, /<meta name="robots" content="([^"]*)"/) || "";
  // Kept out of search: the 404, sign-in dashboards, and the partner application (a link people are sent, not a page to find).
  if (["404", "account", "partners", "scouts", "partners/apply"].includes(route) !== /noindex/.test(robots)) problems.push(`robots ${robots}`);
  if (seen.has(canonical)) problems.push(`same canonical as ${seen.get(canonical)}`);
  seen.set(canonical, path);
  ok(!problems.length, `${path}${problems.length ? ": " + problems.join("; ") : ""}`);
}

console.log("Discovery files");
const robots = await (await get("/robots.txt")).text();
ok(/^User-agent: \*$/m.test(robots) && /^Allow: \/$/m.test(robots) && /^Disallow: \/api\/$/m.test(robots) && robots.includes(`Sitemap: ${SITE}/sitemap.xml`), "robots.txt lets every crawler read the pages, keeps out /api/, names the sitemap");
ok(!/^Disallow: \/$/m.test(robots) && !/GPTBot|ClaudeBot|PerplexityBot|Google-Extended/.test(robots), "robots.txt doesn't shut out AI crawlers");
const smr = await get("/sitemap.xml");
const sitemap = await smr.text();
const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
ok(/xml/.test(smr.headers.get("content-type")) && sitemap.startsWith("<?xml"), "sitemap.xml is XML");
// (and the kits gallery: /kits and a page per kit, made from web/kits, checked in verify-kits.mjs)
const kitLocs = locs.filter((u) => /\/kits(\/[a-z0-9-]+)?$/.test(u));
ok(locs.length - kitLocs.length === indexable.length && indexable.every(({ route }) => locs.includes(SITE + (route ? "/" + route : "/"))), `sitemap lists every indexable page (${locs.length - kitLocs.length}, and ${kitLocs.length} of the kits gallery)`);
ok(!locs.some((u) => ["404", "account", "partners", "scouts", "partners/apply", "case-studies"].some((r) => u === `${SITE}/${r}`)), "sitemap leaves out the 404, noindex pages and moved addresses");
ok([...sitemap.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)].every((m) => /^\d{4}-\d{2}-\d{2}$/.test(m[1])), "lastmod dates are W3C dates");
const llms = await (await get("/llms.txt")).text();
const links = [...llms.matchAll(/\]\((https?:\/\/[^)]+)\)/g)].map((m) => m[1]);
ok(/^# StyleLift\n\n> /.test(llms) && /^## Optional$/m.test(llms), "llms.txt: title, summary, sections, an Optional section (llmstxt.org)");
ok(indexable.every(({ route }) => links.includes(SITE + (route ? "/" + route : "/"))), "llms.txt links every indexable page");
ok(!/\{\{site\}\}/.test(llms) && !/case-studies|search\?q=/.test(llms), "llms.txt has no placeholders or dead addresses");
let dead = [];
for (const u of new Set([...links, ...locs])) { const r = await get(u.replace(SITE, "")); if (r.status !== 200) dead.push(`${u} ${r.status}`); }
ok(!dead.length, `every link in llms.txt and the sitemap answers 200${dead.length ? ": " + dead.join(", ") : ""}`);
ok((await (await get("/seo-test-key-0123456789.txt")).text()) === "seo-test-key-0123456789", "the IndexNow key file is served when INDEXNOW_KEY is set");

console.log("One address per page");
for (const [from, to] of [["/pricing/", "/pricing"], ["/pricing.html", "/pricing"], ["/index", "/"], ["/index.html", "/"], ["/blog/how-we-measure/", "/blog/how-we-measure"], ["/case-studies", "/use-cases"], ["/case-studies?ref=abc", "/use-cases?ref=abc"]]) {
  const r = await get(from);
  ok(r.status === 301 && r.headers.get("location") === to, `${from} → 301 ${to}`);
}
ok((await get("/no-such-page")).status === 404 && (await get("/no-such-page/")).status === 404, "an unknown address is a 404, with or without a slash");

console.log("Head and files from seo.mjs");
const h = headFor({ site: SITE, route: "blog/x", meta: { title: "A </script><b> | StyleLift", description: "d", image: "/assets/a.png", published_time: "2026-01-02" }, body: "" });
ok(!h.schema.slice(0, -9).includes("</script>") && JSON.parse(h.schema.replace(/^<script[^>]*>|<\/script>$/g, ""))["@graph"].find((n) => n["@type"] === "BlogPosting").headline === "A </script><b>", "a title can't end the structured data early");
ok(h.image === SITE + "/assets/a.png" && h.ogType === "article", "image made absolute; blog posts are articles");
const hc = headFor({ site: SITE, route: "docs/x", meta: { title: "T & U {{icon:x}}" }, card: "/assets/share/docs-x.jpg?v=1" });
ok(hc.image === SITE + "/assets/share/docs-x.jpg?v=1" && hc.imageMeta.includes('content="1200"') && hc.imageMeta.includes('content="T &amp; U &#123;&#123;icon:x}}"'), "a page's card is its share image, with its size and alt text");
ok(!h.imageMeta.includes("og:image:width") && headFor({ site: SITE, route: "x", meta: {} }).imageMeta.includes('content="1280"'), "a page's own image has no guessed size; the poster says 1280x720");
ok(!sitemapXml(SITE, [{ route: "x", meta: { robots: "noindex, follow" } }]).includes("/x<"), "sitemapXml skips noindex pages");
ok(llmsTxt(SITE, [{ route: "privacy", meta: { title: "Privacy | StyleLift", description: "p" } }], "# StyleLift\n\n> s").includes("## Optional\n\n- [Privacy](https://stylelift.org/privacy): p"), "llmsTxt files policy pages under Optional");
ok(JSON.stringify(faqOf(`<details name="f"><summary>Q &amp; A?<i></i></summary><p>Yes, <a href="/x">really</a>.</p><p>Two.</p></details>`)) === JSON.stringify([{ q: "Q & A?", a: "Yes, really. Two." }]), "faqOf reads the page's questions as plain text");

console.log("Static export");
const out = join(dir, "static");
const st = spawnSync(process.execPath, [join(here, "server.mjs"), "--static", out], { env: { ...process.env, STYLELIFT_SITE_URL: SITE, INDEXNOW_KEY: "" }, encoding: "utf8" });
ok(st.status === 0, "the static export runs");
ok(["robots.txt", "sitemap.xml", "llms.txt"].every((f) => existsSync(join(out, f))) && readFileSync(join(out, "sitemap.xml"), "utf8") === sitemap, "it writes robots.txt, sitemap.xml and llms.txt at the root, the same as the server's");

console.log(failed ? `\n${failed} failed` : "\nAll passed");
done(failed ? 1 : 0);
