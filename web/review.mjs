// Review links: a page from Studio, shared at an address nobody can guess, where clients click on it to leave comments.
// Each comment is pinned to a layer (Studio's layer ids), so Studio can show exactly what it's about. Only the one
// who shared it (with the key Studio keeps) can update the page, mark comments done or stop sharing.
//
//   POST   /api/review                      (a Pro or Team account) { title, url, pages: [{ name, html }] } → { id, key, link, expires }
//   PUT    /api/review/<id>                  (owner) a new version of the pages; the comments stay
//   DELETE /api/review/<id>                  (owner) stop sharing: the page and its comments are wiped
//   GET    /api/review/<id>                  { title, version, updated, expires, pages, comments }
//   POST   /api/review/<id>/comments         { name, text, page, layer, rx, ry, width, label }  (anyone with the link)
//   PATCH  /api/review/<id>/comments/<cid>   (owner) { done }
//   GET    /r/<id>                           the review page
//   GET    /r/<id>/<n>                       page n, in a sandbox, with the comment picker added
//
// Kept: the pages as shared and the comments, for 30 days after the last update (STYLELIFT_REVIEW_DAYS), then
// wiped. Wiping overwrites the files, so nothing of them is left. One server process, like the AI accounts.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { localEnv } from "./browserless.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const SITE = join(here, "site");
export const LIMITS = { body: 40 * 1024 * 1024, pages: 20, page: 25 * 1024 * 1024, comments: 1000, text: 2000, name: 60 };
const DAY = 86400000;

export function reviewSettings() {
  const env = { ...localEnv(), ...process.env };
  const days = Number(env.STYLELIFT_REVIEW_DAYS), ms = Number(env.STYLELIFT_REVIEW_KEEP_MS); // (the second is for tests)
  return { dir: join(env.STYLELIFT_DATA_DIR || join(here, ".data"), "reviews"), keepMs: ms > 0 ? ms : (days > 0 ? days : 30) * DAY };
}

const problem = (status, message, extra = {}) => Object.assign(new Error(message), { status, extra });
const sha = (s) => createHash("sha256").update(s).digest("hex");
const ID = /^[\w-]{22}$/;
const str = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Where reviews are kept: one record per review (with its comments), one file per page. */
class Store {
  constructor({ dir, keepMs, now }) {
    Object.assign(this, { dir, keepMs, now });
    mkdirSync(dir, { recursive: true });
  }
  file(id, n) { return join(this.dir, n === undefined ? `${id}.json` : `${id}.${n}.html`); }
  write(path, data) {
    writeFileSync(path + ".next", data, { mode: 0o600 });
    renameSync(path + ".next", path);
  }
  /** A review that's still shared (null: never was, wiped, or past its time, which wipes it now). */
  get(id) {
    if (!ID.test(id) || !existsSync(this.file(id))) return null;
    const r = JSON.parse(readFileSync(this.file(id), "utf8"));
    if (r.wiped) return null;
    if (this.now() > r.expires) { this.wipe(r); return null; }
    return r;
  }
  save(r) { this.write(this.file(r.id), JSON.stringify(r)); }
  page(r, n) { return readFileSync(this.file(r.id, n), "utf8"); }
  setPages(r, pages) {
    pages.forEach((p, n) => this.write(this.file(r.id, n), p.html));
    for (let n = pages.length; n < (r.pages?.length || 0); n++) this.write(this.file(r.id, n), ""); // pages no longer shared: emptied
    r.pages = pages.map((p) => ({ name: p.name, bytes: Buffer.byteLength(p.html) }));
  }
  /** Gone for good: every file overwritten, only a note that it was here is left. */
  wipe(r) {
    for (let n = 0; n < (r.pages?.length || 0); n++) this.write(this.file(r.id, n), "");
    this.write(this.file(r.id), JSON.stringify({ id: r.id, wiped: true }));
  }
  sweep() {
    for (const f of readdirSync(this.dir)) if (/^[\w-]{22}\.json$/.test(f)) { try { this.get(f.slice(0, 22)); } catch {} }
  }
}

/** What Studio sends to share: a title, the page's address and its pages (each one HTML file). */
function readPages(body) {
  const list = Array.isArray(body?.pages) ? body.pages : [];
  if (!list.length) throw problem(400, "There's no page to share.");
  if (list.length > LIMITS.pages) throw problem(413, `Share up to ${LIMITS.pages} pages at a time.`);
  return list.map((p, i) => {
    const html = typeof p?.html === "string" ? p.html : "";
    if (!/<html[\s>]|<body[\s>]|<!doctype/i.test(html.slice(0, 4000))) throw problem(400, "That page couldn't be read.");
    if (Buffer.byteLength(html) > LIMITS.page) throw problem(413, "That page is too big to share.");
    return { name: str(p.name, 80).trim() || `Page ${i + 1}`, html };
  });
}
/** The comment picker, added to each shared page (it runs in the page's sandbox, see review-frame.js). */
function withPicker(html) {
  const js = readFileSync(join(SITE, "assets", "review-frame.js"), "utf8").replace(/<\/script/gi, "<\\/script");
  const tag = `<script data-sl-review>${js}</script>`;
  return /<\/body\s*>/i.test(html) ? html.replace(/<\/body\s*>(?![\s\S]*<\/body\s*>)/i, `${tag}</body>`) : html + tag;
}

/** Answers /api/review/… and /r/… requests. `send`, `readBody`, `page(…)` (the review page, icons filled in) and `headers` (the site's own page headers) come from the server. */
export function createReviews({ send, readBody, page, accounts = null, headers = {}, settings = reviewSettings(), now = Date.now, log = (m) => console.error(m) }) {
  const store = new Store({ ...settings, now });
  const seen = new Map();
  const limit = (key, most, ms) => {
    const t = (seen.get(key) || []).filter((x) => now() - x < ms);
    seen.set(key, t);
    if (t.length >= most) return false;
    t.push(now());
    return true;
  };
  setInterval(() => {
    for (const [k, t] of seen) if (t.every((x) => now() - x > DAY)) seen.delete(k);
    try { store.sweep(); } catch (e) { log("Review sweep failed: " + e); }
  }, 3600000).unref();
  const owner = (req, r) => {
    const key = /^Bearer (\S{20,100})$/.exec(req.headers.authorization || "")?.[1] || "";
    return !!key && timingSafeEqual(Buffer.from(r.hash), Buffer.from(sha(key)));
  };
  const linkOf = (req, id) => {
    const host = String(req.headers.host || "localhost");
    const proto = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ? "http" : "https";
    return `${proto}://${host}/r/${id}`;
  };
  const view = (r, mine) => ({
    id: r.id, title: r.title, url: mine ? r.url : undefined, version: r.version, updated: r.updated, expires: r.expires,
    pages: r.pages.map((p) => p.name),
    comments: r.comments.map((c) => ({ ...c, ip: undefined })),
  });
  const body = async (req, max) => {
    if (!/^application\/json\b/i.test(req.headers["content-type"] || "")) throw problem(415, "Bad request.");
    if (Number(req.headers["content-length"] || 0) > max) throw problem(413, "That's too big to share.");
    try { return JSON.parse(await readBody(req, max)); } catch (e) { throw problem(String(e?.message).includes("too large") ? 413 : 400, String(e?.message).includes("too large") ? "That's too big to share." : "Bad request."); }
  };
  const NOT_HERE = "This review link has expired or was removed.";
  const pageHeaders = {
    // the shared page runs in a sandbox of its own: it can't reach this site, and it can't call anywhere else
    "content-security-policy": "sandbox allow-scripts allow-popups; default-src 'none'; img-src data: blob: https: http:; media-src data: blob: https: http:; font-src data: https: http:; style-src 'unsafe-inline' data: https: http:; script-src 'unsafe-inline'; frame-src https:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
    "referrer-policy": "no-referrer",
    "x-robots-tag": "noindex, nofollow",
    "cache-control": "no-store",
  };

  async function handle(req, res, path, ip) {
    let m;
    const json = (status, data) => send(res, status, data, undefined, { "cache-control": "no-store", "referrer-policy": "no-referrer" });
    // the review page and its pages
    if ((m = /^\/r\/([\w-]{22})(?:\/(\d{1,2}))?\/?$/.exec(path)) && (req.method === "GET" || req.method === "HEAD")) {
      const r = store.get(m[1]);
      if (m[2] !== undefined) {
        if (!r || Number(m[2]) >= r.pages.length) return send(res, 404, NOT_HERE, "text/plain; charset=utf-8", pageHeaders), true;
        return send(res, 200, withPicker(store.page(r, Number(m[2]))), "text/html; charset=utf-8", pageHeaders), true;
      }
      const html = page(r ? { id: r.id, title: r.title } : null);
      return send(res, r ? 200 : 404, html, "text/html; charset=utf-8", { ...headers, "referrer-policy": "no-referrer", "x-robots-tag": "noindex, nofollow", "cache-control": "no-store" }), true;
    }
    if (!path.startsWith("/api/review")) return false;
    try {
      if (path === "/api/review" && req.method === "POST") {
        // review links come with the paid plans: the account's token comes with the request
        if (!accounts?.on()) throw problem(503, "Review links aren't set up on this server.", { code: "off" });
        const account = accounts.find(req);
        if (!account) throw problem(401, "This account isn't known here.", { code: "account" });
        const plan = await accounts.planOf(account);
        if (!["pro", "team"].includes(plan)) throw problem(402, "Review links come with Pro and Team.", { code: "plan" });
        if (!limit("new:" + ip, 20, DAY)) throw problem(429, "That's a lot of review links today. Try again tomorrow.");
        const b = await body(req, LIMITS.body);
        const pages = readPages(b);
        const id = randomBytes(16).toString("base64url"), key = randomBytes(24).toString("base64url");
        const at = now();
        const r = { id, hash: sha(key), title: str(b.title, 120).trim() || "Untitled page", url: str(b.url, 500), version: 1, created: at, updated: at, expires: at + settings.keepMs, pages: [], comments: [] };
        store.setPages(r, pages);
        store.save(r);
        return json(201, { id, key, link: linkOf(req, id), version: 1, expires: r.expires }), true;
      }
      if (!(m = /^\/api\/review\/([\w-]{22})(\/comments(?:\/([\w-]{10,40}))?)?$/.exec(path))) throw problem(404, "Not found.");
      const r = store.get(m[1]);
      if (!r) throw problem(404, NOT_HERE, { code: "gone" });
      const mine = owner(req, r);
      if (!m[2]) {
        if (req.method === "GET") return json(200, view(r, mine)), true;
        if (!mine) throw problem(403, "Only the person who shared this page can change it.");
        if (req.method === "DELETE") { store.wipe(r); return json(200, { ok: true }), true; }
        if (req.method === "PUT") {
          const b = await body(req, LIMITS.body);
          store.setPages(r, readPages(b));
          if (typeof b.title === "string" && b.title.trim()) r.title = str(b.title, 120).trim();
          r.version++;
          r.updated = now();
          r.expires = r.updated + settings.keepMs;
          store.save(r);
          return json(200, { version: r.version, expires: r.expires, link: linkOf(req, r.id) }), true;
        }
        throw problem(405, "Not allowed.");
      }
      if (!m[3] && req.method === "POST") {
        // anyone with the link: a name, words, and where on the page
        if (!limit("comment:" + ip, 40, 3600000)) throw problem(429, "That's a lot of comments at once. Wait a little, then try again.");
        if (r.comments.length >= LIMITS.comments) throw problem(409, "This page has as many comments as it can take.");
        const b = await body(req, 16000);
        const text = str(b.text, LIMITS.text + 1).trim();
        if (!text) throw problem(400, "Write a comment first.");
        if (text.length > LIMITS.text) throw problem(400, `Keep it under ${LIMITS.text} characters.`);
        const num = (v, lo, hi) => Math.min(hi, Math.max(lo, Number(v) || 0));
        const pageN = Math.round(num(b.page, 0, r.pages.length - 1));
        const c = {
          id: randomBytes(9).toString("base64url"), n: (r.comments.at(-1)?.n || 0) + 1, at: now(), version: r.version, page: pageN,
          name: str(b.name, LIMITS.name).trim() || "Guest", text,
          layer: /^\d{1,10}$/.test(String(b.layer ?? "")) ? String(b.layer) : "", rx: num(b.rx, 0, 1), ry: num(b.ry, 0, 1),
          width: Math.round(num(b.width, 200, 4000)), label: str(b.label, 80).trim(), done: false,
        };
        r.comments.push(c);
        store.save(r);
        return json(201, c), true;
      }
      if (m[3] && req.method === "PATCH") {
        if (!mine) throw problem(403, "Only the person who shared this page can mark comments done.");
        const c = r.comments.find((x) => x.id === m[3]);
        if (!c) throw problem(404, "That comment isn't here any more.");
        const b = await body(req, 2000);
        c.done = !!b.done;
        store.save(r);
        return json(200, c), true;
      }
      throw problem(405, "Not allowed.");
    } catch (e) {
      if (!e?.status) log("Review request failed: " + (e?.stack || e));
      json(e?.status || 500, { error: e?.status ? e.message : "Something went wrong. Please try again.", ...(e?.extra || {}) });
      return true;
    }
  }
  return { handle, store };
}

/** The review page itself (the server fills its icons): the shared page in the middle, comments at the side. */
export function reviewPage(r) {
  const title = r ? esc(r.title) : "Review link";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${title} | Review on StyleLift</title>
<link rel="icon" href="/assets/mark.svg" type="image/svg+xml">
<link rel="preload" href="/assets/fonts/geist.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/review.css">
${r ? `<script src="/assets/review.js" defer></script>` : ""}
</head>
<body${r ? ` data-review="${esc(r.id)}"` : ""}>
${r ? `<header class="rv-top">
  <a class="rv-brand" href="/" target="_blank" rel="noopener" aria-label="StyleLift"><img src="/assets/mark.svg" alt="" width="26" height="26"></a>
  <div class="rv-name"><b>${title}</b><small data-meta>Shared for review</small></div>
  <div class="rv-sizes" role="radiogroup" aria-label="Screen size">
    <button type="button" role="radio" aria-checked="true" data-width="1440">{{icon:monitor}}<span>Desktop</span></button>
    <button type="button" role="radio" aria-checked="false" data-width="810">{{icon:tablet}}<span>Tablet</span></button>
    <button type="button" role="radio" aria-checked="false" data-width="390">{{icon:smartphone}}<span>Phone</span></button>
  </div>
  <select class="rv-pages" aria-label="Page" hidden></select>
  <button type="button" class="rv-comment" aria-pressed="false" data-comment>{{icon:message-square-plus}}<span>Comment</span><kbd>C</kbd></button>
</header>
<main class="rv-main">
  <section class="rv-stage" aria-label="The page">
    <div class="rv-hint" data-hint hidden>{{icon:mouse-pointer-click}}Click anything on the page to comment on it. <kbd>Esc</kbd> to stop.</div>
    <div class="rv-canvas"><div class="rv-scaler"><iframe title="The shared page" sandbox="allow-scripts allow-popups" referrerpolicy="no-referrer"></iframe><div class="rv-pins" aria-hidden="true"></div></div></div>
  </section>
  <aside class="rv-side" aria-label="Comments">
    <div class="rv-side-head"><b>Comments</b><span class="rv-count" data-count>0</span>
      <label class="rv-done-toggle"><input type="checkbox" data-show-done> Show done</label></div>
    <form class="rv-form" data-form hidden>
      <div class="rv-on" data-on></div>
      <textarea name="text" rows="3" maxlength="2000" placeholder="What should change here?" required></textarea>
      <div class="rv-form-row"><input name="name" maxlength="60" placeholder="Your name" autocomplete="name"><button type="button" class="rv-cancel" data-cancel>Cancel</button><button type="submit" class="rv-post">Post</button></div>
      <p class="rv-error" data-error hidden></p>
    </form>
    <ol class="rv-list" data-list></ol>
    <div class="rv-empty" data-empty>{{icon:message-square}}<b>No comments yet</b><span>Press Comment, then click anything on the page.</span></div>
    <p class="rv-foot">Shared with StyleLift. Anyone with this link can see the page and its comments.</p>
  </aside>
</main>` : `<main class="rv-gone"><img src="/assets/mark.svg" alt="" width="44" height="44"><h1>This review link has expired or was removed</h1><p>Ask the person who shared it for a new link.</p><a href="/">Go to StyleLift</a></main>`}
</body>
</html>`;
}
