// Review links, the server half (web/review.mjs), run for real: sharing a page (Pro and Team only), the review page and the shared page
// in its sandbox, comments from anyone with the link, what only the owner can do, a new version, stopping, and expiry.
// After a review is stopped or expires, nothing of the page or its comments is left on disk.
//   node web/verify-review.mjs
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, failed = 0;
const ok = (c, m) => { if (c) passed++; else failed++; console.log(`  ${c ? "✓" : "✗"} ${m}`); };
const servers = [];
async function start(env = {}) {
  const port = 8500 + Math.floor(Math.random() * 90) + servers.length * 100;
  const dir = mkdtempSync(join(tmpdir(), "sl-review-data-"));
  const p = spawn(process.execPath, [join(here, "server.mjs"), "--port", String(port)], { stdio: "ignore", env: { ...process.env, MONGODB_URI: "", PAYSTACK_TEST_SECRET_KEY: "", PAYSTACK_LIVE_SECRET_KEY: "", STYLELIFT_DATA_DIR: dir, STYLELIFT_ADMIN_KEY: ADMIN, ...env } });
  servers.push(p);
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 60; i++) { try { await fetch(base + "/"); break; } catch { await sleep(150); } }
  return { base, dir: join(dir, "reviews") };
}
const call = async (base, path, { method = "GET", body, key, type = "application/json" } = {}) => {
  const r = await fetch(base + path, { method, headers: { ...(body !== undefined ? { "content-type": type } : {}), ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: r.status, headers: r.headers, text, json };
};
const MARK = "sl-unique-content-7f3a";
const ADMIN = "admin-key-for-tests-0123456789";
/** A Pro account (made, then upgraded with the admin key, as a payment would). */
const proAccount = async (base) => {
  const token = (await call(base, "/api/account", { method: "POST", body: {} })).json.token;
  await call(base, "/api/admin/plan", { method: "POST", body: { account: token.split(".")[0], plan: "pro" }, key: ADMIN });
  return token;
};
const page = (h1) => `<!doctype html><html><head><title>Lumi</title></head><body><section data-sl-id="2"><h1 data-sl-id="3">${h1}</h1><p data-sl-id="4">${MARK}</p></section></body></html>`;

try {
  const s = await start();
  // review links come with Pro and Team
  const free = (await call(s.base, "/api/account", { method: "POST", body: {} })).json?.token;
  const asFree = await call(s.base, "/api/review", { method: "POST", body: { pages: [{ html: page("x") }] }, key: free });
  ok((await call(s.base, "/api/review", { method: "POST", body: { pages: [{ html: page("x") }] } })).status === 401 && asFree.status === 402 && asFree.json?.code === "plan" && /Pro and Team/.test(asFree.json.error), "sharing needs an account on Pro or Team: a free one is told where review links are");
  ok((await call(s.base, "/api/admin/plan", { method: "POST", body: { account: free.split(".")[0], plan: "pro" }, key: "x".repeat(30) })).status === 401 && (await call(s.base, "/api/admin/plan", { method: "POST", body: { account: free.split(".")[0], plan: "gold" }, key: ADMIN })).status === 400, "only the admin key sets a plan, and only to a real one");
  const up = await call(s.base, "/api/admin/plan", { method: "POST", body: { account: free.split(".")[0], plan: "pro" }, key: ADMIN });
  ok(up.status === 200 && up.json.plan === "pro" && up.json.total === 300 && (await call(s.base, "/api/account", { key: free })).json?.plan === "pro", "upgraded to Pro: 300 AI credits, and the account says so");
  const pro = free;
  ok((await call(s.base, "/api/review", { method: "POST", body: "x", type: "text/plain", key: pro })).status === 415 && (await call(s.base, "/api/review", { method: "POST", body: { pages: [{ html: "not a page" }] }, key: pro })).status === 400 && (await call(s.base, "/api/review", { method: "POST", body: { pages: [] }, key: pro })).status === 400, "only json, and only real pages, are shared");
  const made = await call(s.base, "/api/review", { method: "POST", key: pro, body: { title: `Lumi <script>alert(1)</script>`, url: "https://lumi.example/", pages: [{ name: "Home", html: page("Pay like a local.") }, { name: "About", html: page("About us") }] } });
  const { id, key, link } = made.json || {};
  ok(made.status === 201 && /^[\w-]{22}$/.test(id || "") && /^[\w-]{32}$/.test(key || "") && link === `${s.base}/r/${id}`, "sharing gives a link nobody can guess, and a key that stays with the one who shared it");

  const app = await call(s.base, `/r/${id}`);
  ok(app.status === 200 && app.text.includes(`data-review="${id}"`) && app.text.includes("Lumi &lt;script&gt;") && !app.text.includes("<script>alert") && /script-src 'self'/.test(app.headers.get("content-security-policy") || "") && app.headers.get("x-robots-tag")?.includes("noindex") && app.headers.get("referrer-policy") === "no-referrer", "the review page: the title as text, no search engines, the link not passed on");
  ok(app.text.includes('<svg class="i i-monitor"') && !/\{\{icon:/.test(app.text), "its icons are filled in");
  const shared = await call(s.base, `/r/${id}/0`);
  const csp = shared.headers.get("content-security-policy") || "";
  ok(shared.status === 200 && shared.text.includes("Pay like a local.") && /<script data-sl-review>[\s\S]*postMessage[\s\S]*<\/script><\/body>/.test(shared.text), "the shared page is served with the comment picker added at the end");
  ok(/^sandbox allow-scripts allow-popups;/.test(csp) && /connect-src 'none'/.test(csp) && /frame-ancestors 'self'/.test(csp) && /form-action 'none'/.test(csp), "the shared page runs in a sandbox: it can't reach this site, call anywhere, or be shown on other sites");
  ok((await call(s.base, `/r/${id}/2`)).status === 404 && (await call(s.base, `/r/${"a".repeat(22)}`)).status === 404 && (await call(s.base, `/r/../server.mjs`)).status === 404, "pages it doesn't have, and links that don't exist, aren't found");

  const pub = await call(s.base, `/api/review/${id}`);
  const own = await call(s.base, `/api/review/${id}`, { key });
  ok(pub.json?.pages?.join() === "Home,About" && pub.json.version === 1 && pub.json.url === undefined && own.json?.url === "https://lumi.example/", "anyone with the link sees the pages and comments; only the owner sees where it came from");

  // comments from anyone with the link
  ok((await call(s.base, `/api/review/${id}/comments`, { method: "POST", body: { text: "  " } })).status === 400 && (await call(s.base, `/api/review/${id}/comments`, { method: "POST", body: { text: "x".repeat(2001) } })).status === 400, "an empty or too long comment is refused");
  const c1 = await call(s.base, `/api/review/${id}/comments`, { method: "POST", body: { name: "Ada", text: "Make this bigger", page: 0, layer: "3", rx: 0.25, ry: 1.7, width: 1440, label: "Pay like a local." } });
  const c2 = await call(s.base, `/api/review/${id}/comments`, { method: "POST", body: { text: "<b>hi</b>", page: 9, layer: "x\"><script>", width: 5 } });
  ok(c1.status === 201 && c1.json.n === 1 && c1.json.layer === "3" && c1.json.rx === 0.25 && c1.json.ry === 1 && c1.json.name === "Ada" && c1.json.version === 1, "a comment keeps its layer and where on it, numbered");
  ok(c2.status === 201 && c2.json.n === 2 && c2.json.layer === "" && c2.json.page === 1 && c2.json.width === 200 && c2.json.name === "Guest" && c2.json.text === "<b>hi</b>", "whatever is sent is kept in bounds (a made up layer, page or size), and words stay words");
  ok((await call(s.base, `/api/review/${id}/comments/${c1.json.id}`, { method: "PATCH", body: { done: true } })).status === 403, "only the owner can mark a comment done");
  const done = await call(s.base, `/api/review/${id}/comments/${c1.json.id}`, { method: "PATCH", body: { done: true }, key });
  ok(done.status === 200 && done.json.done === true, "the owner can");

  // a new version
  ok((await call(s.base, `/api/review/${id}`, { method: "PUT", body: { pages: [{ html: page("x") }] } })).status === 403 && (await call(s.base, `/api/review/${id}`, { method: "PUT", body: { pages: [{ html: page("x") }] }, key: "w".repeat(32) })).status === 403, "only the owner can update it");
  const v2 = await call(s.base, `/api/review/${id}`, { method: "PUT", body: { title: "Lumi v2", pages: [{ name: "Home", html: page("Care like a friend.") }] }, key });
  const after = await call(s.base, `/api/review/${id}`);
  ok(v2.status === 200 && v2.json.version === 2 && after.json.title === "Lumi v2" && after.json.comments.length === 2 && (await call(s.base, `/r/${id}/0`)).text.includes("Care like a friend.") && (await call(s.base, `/r/${id}/1`)).status === 404, "a new version: the new page, the same link, the comments kept (a page no longer shared is gone)");
  ok(readFileSync(join(s.dir, `${id}.1.html`), "utf8") === "", "the page no longer shared was emptied on disk");

  // stopping: gone for good
  ok((await call(s.base, `/api/review/${id}`, { method: "DELETE" })).status === 403, "only the owner can stop sharing");
  const stop = await call(s.base, `/api/review/${id}`, { method: "DELETE", key });
  const gone = await call(s.base, `/r/${id}`);
  ok(stop.status === 200 && gone.status === 404 && /expired or was removed/.test(gone.text) && (await call(s.base, `/r/${id}/0`)).status === 404 && (await call(s.base, `/api/review/${id}`)).json?.code === "gone", "stopped: the link says so, and the page and its comments can't be reached");
  const left = readdirSync(s.dir).filter((f) => f.startsWith(id)).map((f) => readFileSync(join(s.dir, f), "utf8")).join("");
  ok(!left.includes(MARK) && !left.includes("Make this bigger") && !left.includes("Ada") && JSON.parse(readFileSync(join(s.dir, `${id}.json`), "utf8")).wiped === true, "nothing of the page or its comments is left on disk");

  // expiry
  const e = await start({ STYLELIFT_REVIEW_KEEP_MS: "1500" });
  const ePro = await proAccount(e.base);
  const short = (await call(e.base, "/api/review", { method: "POST", key: ePro, body: { pages: [{ html: page("Short") }] } })).json;
  const fresh = (await call(e.base, `/r/${short.id}`)).status;
  await sleep(1800);
  ok(fresh === 200 && (await call(e.base, `/r/${short.id}`)).status === 404 && !readdirSync(e.dir).map((f) => readFileSync(join(e.dir, f), "utf8")).join("").includes(MARK), "after its time the link expires and the page is wiped");

  // limits
  let last = 0;
  for (let i = 0; i < 41; i++) last = (await call(e.base, `/api/review/${(await call(e.base, "/api/review", { method: "POST", key: ePro, body: { pages: [{ html: page("L") }] } })).json?.id || "x".repeat(22)}/comments`, { method: "POST", body: { text: "hi" } })).status;
  ok(last === 404 || last === 429, "sharing and commenting are limited per connection");
  // without an admin key on the server, there's no way to set a plan
  const plain = await start({ STYLELIFT_ADMIN_KEY: "" });
  ok((await call(plain.base, "/api/admin/plan", { method: "POST", body: { account: "x", plan: "pro" }, key: ADMIN })).status === 503, "without STYLELIFT_ADMIN_KEY there's no way to set a plan");
} finally {
  for (const p of servers) p.kill();
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
