// Tells the IndexNow search engines (Bing, whose index ChatGPT search and Copilot draw on, plus Yandex, Seznam, Naver
// and others) which pages changed, so they're crawled again within hours instead of whenever the crawler comes by.
// Run it after a deploy that changes pages. It reads the live sitemap, so it sends exactly the pages the site has.
//
//   INDEXNOW_KEY=<key> node web/indexnow.mjs              every page in the live sitemap
//   INDEXNOW_KEY=<key> node web/indexnow.mjs /pricing /   just these pages
//   … --dry                                               show what would be sent, send nothing
//
// The server publishes the key at /<key>.txt when INDEXNOW_KEY is set (set the same value on Render), and IndexNow
// checks that file before it accepts anything. Make a key once: 32 letters and digits, e.g. node -e
// "console.log(require('crypto').randomBytes(16).toString('hex'))". STYLELIFT_SITE_URL picks the site (stylelift.org).
import { siteUrl } from "./seo.mjs";

const args = process.argv.slice(2);
const dry = args.includes("--dry");
const paths = args.filter((a) => a.startsWith("/"));
const site = siteUrl();
const key = process.env.INDEXNOW_KEY || "";
const fail = (m) => { console.error(m); process.exit(1); };
if (!/^[A-Za-z0-9-]{8,128}$/.test(key)) fail("Set INDEXNOW_KEY (8 to 128 letters, digits or dashes), the same value the server has.");

let urls = paths.map((p) => site + p);
if (!urls.length) {
  const r = await fetch(`${site}/sitemap.xml`).catch(() => null);
  if (!r?.ok) fail(`Couldn't read ${site}/sitemap.xml${r ? ` (${r.status})` : ""}.`);
  urls = [...(await r.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
}
urls = [...new Set(urls)].filter((u) => u.startsWith(site + "/"));
if (!urls.length) fail("No pages to send.");

const keyLocation = `${site}/${key}.txt`;
const live = await fetch(keyLocation).then((r) => (r.ok ? r.text() : "")).catch(() => "");
if (live.trim() !== key) fail(`${keyLocation} doesn't show the key yet: set INDEXNOW_KEY on the server and deploy first.`);

const body = { host: new URL(site).host, key, keyLocation, urlList: urls };
if (dry) { console.log(JSON.stringify(body, null, 2)); process.exit(0); }
const r = await fetch("https://api.indexnow.org/indexnow", { method: "POST", headers: { "content-type": "application/json; charset=utf-8" }, body: JSON.stringify(body) });
const meaning = { 200: "accepted", 202: "received; the key is being checked", 400: "the request was malformed", 403: "the key file didn't match", 422: "a page isn't on this site, or the key doesn't match it", 429: "too many requests, try later" }[r.status] || "unexpected answer";
console.log(`IndexNow: ${r.status}, ${meaning}. ${urls.length} page${urls.length === 1 ? "" : "s"} sent.`);
process.exit(r.status === 200 || r.status === 202 ? 0 : 1);
