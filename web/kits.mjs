// StyleLift kits: a gallery of pages made with StyleLift, each one credited to the people who designed it.
//
// Two kinds of entry:
//   kit    a page whose licence lets it be shared with changes (MIT, Apache 2.0, CC BY…) or that the owner gave:
//          every export StyleLift makes (HTML, React, Next.js, an Elementor template for WordPress, Figma layers),
//          its design system (DESIGN.md, tokens, Tailwind, CSS variables), a video, an animation prompt and a guide.
//   style  any public site, credited like a reference library: its design system and a picture of it, never its
//          code or its files (those belong to the site). The server refuses code files on a style entry.
//
// Where they come from: built-in kits ship with the site (web/kits/<slug>/kit.json and its files); the admin adds,
// edits, hides and deletes kits in /admin (Kits tab), with files uploaded (MongoDB GridFS on Render, a folder
// otherwise) or linked (a big file kept on Google Drive, Dropbox, R2…). Editing a built-in kit keeps the change as
// the admin's own copy; "Restore" goes back to the one in the code.
//
// Downloads: each file is free, free with a StyleLift account (signed in), or Pro. Free files are plain links; the
// others are asked for with the account's token and served from a link signed for a few minutes.
//
//   GET  /kits, /kits/<slug>                         the pages (server-rendered, in the sitemap and llms.txt)
//   GET  /kits/<slug>/media/<file>                   the video and pictures (byte ranges)
//   GET  /kits/<slug>/files/<file>[?exp=&sig=]       a download
//   POST /api/kits/<slug>/files/<file>/link          { url } for a signed-in or Pro download (Authorization: Bearer)
//   GET  /api/admin/kits                             every kit, the storage used, whether Extract works
//   POST /api/admin/kits                             { slug, …fields }: a new kit
//   POST /api/admin/kits/<slug>                      change it: { …fields } | { action: "delete" | "restore" }
//   PUT  /api/admin/kits/<slug>/files?kind=&label=&name=&access=   upload a file (the body is the file)
//   POST /api/admin/kits/<slug>/files                { kind, label, url, access, name, size }: link a file
//   POST /api/admin/kits/<slug>/files/<file>         { label, access, kind } | { remove: true }
//   POST /api/admin/kits/<slug>/extract              { url }: read a site's design system and picture (hosted browser)
//   POST /api/admin/kits/many                        { slugs, action: show | hide | delete }
//   POST /api/admin/kits/stats                       { action: "reset" }: every view and download count back to zero
//   GET|POST /api/admin/kits/bulk[/run|clear|retry|claim|<id>[/result]]   adding many sites (see "adding many sites")
//   GET|POST /api/admin/kits/publish[/next]          showing a few of them a day (see "publishing a few a day")
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { pipeline } from "node:stream/promises";

export const KINDS = {
  html: { label: "HTML project", ext: ".zip", code: true, about: "Plain HTML and CSS with the pictures and fonts. Open index.html, or put the folder on any host." },
  react: { label: "React project", ext: ".zip", code: true, about: "React with Vite. npm install, then npm run dev." },
  nextjs: { label: "Next.js project", ext: ".zip", code: true, about: "A Next.js app. npm install, then npm run dev; deploys to Vercel as it is." },
  wordpress: { label: "WordPress (Elementor)", ext: ".json", code: true, about: "An Elementor template. In WordPress: Templates, Import Templates, then insert it on a page." },
  figma: { label: "Figma layers", ext: ".zip", code: true, about: "Editable Figma layers with Auto Layout, built by StyleLift's Figma plugin (included, with how to run it)." },
  "design-md": { label: "DESIGN.md", ext: ".md", about: "The design system written for AI coding tools: Cursor, Claude Code, Codex, v0, Lovable." },
  tokens: { label: "Design tokens", ext: ".json", about: "Colours, type, spacing, radii and shadows as JSON." },
  tailwind: { label: "Tailwind v4 theme", ext: ".css", about: "The design system as a Tailwind v4 @theme." },
  css: { label: "CSS variables", ext: ".css", about: "The design system as CSS custom properties." },
  prompt: { label: "Animation prompt", ext: ".md", about: "How the page moves, written as a prompt for AI tools." },
  guide: { label: "Guide", ext: ".md", about: "What is in the kit and how to use each part." },
  other: { label: "File", ext: "", about: "" },
  video: { label: "Video", ext: ".mp4", media: true },
  poster: { label: "Picture", ext: ".jpg", media: true },
  logo: { label: "Logo", ext: ".png", media: true },
};
const ACCESS = ["free", "signin", "pro"];
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;
const RESERVED = ["media", "files", "bulk", "many", "publish", "stats"]; // (addresses the admin API uses itself)
const FILE_ID = /^[\w-]{6,40}$/;
const TYPES = { ".zip": "application/zip", ".json": "application/json; charset=utf-8", ".md": "text/markdown; charset=utf-8", ".css": "text/css; charset=utf-8", ".mp4": "video/mp4", ".webm": "video/webm", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".txt": "text/plain; charset=utf-8", ".ico": "image/x-icon", ".gif": "image/gif", ".fig": "application/octet-stream" };
const typeOf = (name) => TYPES[extname(String(name)).toLowerCase()] || "application/octet-stream";
// (and { as a character reference: the page's own {{icon:…}} and {{include:…}} marks are filled in after, never from a kit's text)
const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\{/g, "&#123;");
const httpUrl = (v) => { try { const u = new URL(String(v)); return /^https?:$/.test(u.protocol) ? u.href : ""; } catch { return ""; } };
const problem = (status, message) => Object.assign(new Error(message), { status });
const clean = (v, n = 200) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n);
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };
/** The name part of a host: linear.app → linear, docs.acme.co.uk → acme (an IP address stays whole). */
const mainLabel = (host) => {
  if (/^\d+(\.\d+){3}$/.test(host)) return host;
  const labels = String(host).split(".").filter((l) => !["www", "app", "en", "home", "web"].includes(l));
  return (labels.length >= 3 && /^(co|com|org|net|ac|gov)$/.test(labels.at(-2)) ? labels.at(-3) : labels.at(-2) || labels[0]) || "";
};
// what an entry shouldn't be shown unseen with: a page name from a block, sign in or error page, a picture this
// small (an empty 1280 × 800 page is about 7 KB; the sparsest real pages measured 18 KB and up)
// browsers that are tools: search engines, link previews, SEO and AI crawlers, monitors, scripts
const BOT_UA = /bot\b|bot\/|crawl|spider|slurp|scrap|preview|fetch|monitor|uptime|pingdom|lighthouse|pagespeed|gtmetrix|headless|phantom|python|curl|wget|httpx|axios|undici|node-|go-http|okhttp|java\/|libwww|facebookexternalhit|whatsapp|telegram|discord|slack|twitter|linkedin|skype|embedly|pinterest|vkshare|ahrefs|semrush|mj12|petal|bytespider|gptbot|chatgpt|claude|anthropic|perplexity|ccbot|cohere|diffbot|amazonbot|applebot|yandex|baidu|duckduck|google(?:bot|other|-)|apis-google|mediapartners|adsbot|feedfetcher/i;
const BLOCKED = /\b(just a moment|attention required|access denied|forbidden|captcha|are you (a )?(human|robot)|verify(ing)? (that )?you|security check|checking your browser|page not found|not found|404|403|502|503|error|log ?in|sign ?in|cookies? (are )?(required|disabled)|enable javascript|unavailable|under maintenance|coming soon|domain (is )?for sale|parked)\b/i;
const EMPTY_SHOT = 12000;
const sizeText = (b) => (!b ? "" : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
const seconds = (s) => (s >= 60 ? `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s` : `${s} s`);

// ── where the files are kept ──────────────────────────────────────────────────────────────────────────────────────
/** MongoDB (the record in stylelift_kits, the bytes in GridFS) when the server has it, a folder otherwise. */
export async function openKitStore({ dir, client = null, database = "stylelift" }) {
  if (client) {
    const { GridFSBucket } = await import("mongodb");
    const db = client.db(database);
    const col = db.collection("stylelift_kits");
    const bucket = new GridFSBucket(db, { bucketName: "stylelift_kit_files" });
    const { _id, ...stored } = (await col.findOne({ _id: "main" })) || {};
    // (everything saved comes back: the publishing schedule and the adding queue too, not only the kits and counts)
    const data = { ...stored, kits: stored.kits || [], stats: stored.stats || {} };
    let queue = Promise.resolve();
    const one = async (id) => (await bucket.find({ filename: id }).limit(1).toArray())[0] || null;
    return {
      backend: "mongodb",
      data,
      save() { const snap = structuredClone(data); queue = queue.catch(() => {}).then(() => col.replaceOne({ _id: "main" }, { _id: "main", ...snap }, { upsert: true })); return queue; },
      async put(id, stream, max) {
        let size = 0;
        const up = bucket.openUploadStream(id);
        stream.on("data", (c) => { size += c.length; if (size > max) stream.destroy(problem(413, `That file is over ${Math.round(max / 1e6)} MB.`)); });
        try { await pipeline(stream, up); } catch (e) { await this.remove(id).catch(() => {}); throw e; }
        return size;
      },
      async size(id) { return (await one(id))?.length ?? null; },
      async open(id, range) { return bucket.openDownloadStreamByName(id, range ? { start: range.start, end: range.end + 1 } : {}); },
      async remove(id) { const f = await one(id); if (f) await bucket.delete(f._id); },
      async used() { const r = await db.collection("stylelift_kit_files.files").aggregate([{ $group: { _id: null, n: { $sum: 1 }, b: { $sum: "$length" } } }]).toArray(); return { files: r[0]?.n || 0, bytes: r[0]?.b || 0 }; },
    };
  }
  const base = join(dir, "kits");
  const files = join(base, "files");
  mkdirSync(files, { recursive: true });
  const record = join(base, "kits.json");
  const data = existsSync(record) ? JSON.parse(readFileSync(record, "utf8")) : { kits: [], stats: {} };
  data.stats ||= {};
  return {
    backend: "disk",
    data,
    save() { writeFileSync(record + ".next", JSON.stringify(data)); renameSync(record + ".next", record); },
    async put(id, stream, max) {
      let size = 0;
      const to = join(files, id);
      stream.on("data", (c) => { size += c.length; if (size > max) stream.destroy(problem(413, `That file is over ${Math.round(max / 1e6)} MB.`)); });
      try { await pipeline(stream, createWriteStream(to + ".part")); } catch (e) { rmSync(to + ".part", { force: true }); throw e; }
      renameSync(to + ".part", to);
      return size;
    },
    async size(id) { const f = join(files, id); return existsSync(f) ? statSync(f).size : null; },
    async open(id, range) { return createReadStream(join(files, id), range || {}); },
    async remove(id) { rmSync(join(files, id), { force: true }); },
    async used() { const all = readdirSync(files).filter((f) => !f.endsWith(".part")); return { files: all.length, bytes: all.reduce((n, f) => n + statSync(join(files, f)).size, 0) }; },
  };
}

/** The kits that ship with the site: web/kits/<slug>/kit.json, its files beside it. */
export function builtinKits(root) {
  if (!existsSync(root)) return [];
  const out = [];
  for (const slug of readdirSync(root).sort()) {
    const f = join(root, slug, "kit.json");
    if (!SLUG.test(slug) || !existsSync(f)) continue;
    try {
      const k = JSON.parse(readFileSync(f, "utf8"));
      k.slug = slug;
      k.files = (k.files || []).map((x) => ({ ...x, source: "repo", path: join(root, slug, x.name), size: x.size || (existsSync(join(root, slug, x.name)) ? statSync(join(root, slug, x.name)).size : 0) })).filter((x) => existsSync(x.path));
      out.push(k);
    } catch (e) { console.error(`kit ${slug}: ${e.message}`); }
  }
  return out;
}

// ── the gallery ───────────────────────────────────────────────────────────────────────────────────────────────────
export function createKits({ send, accounts, ledger, store, builtins = [], kitsRoot = "", render, extract = null, finish = null, robots = null, announce = null, storageLimit = 0, maxBytes = 200e6, now = Date.now, secret = randomBytes(32), pause = 1500, resume = 4000, every = 5 * 60000, allowLocal = false }) {
  const isOn = () => !!store;
  /** Every kit as the gallery sees it: the built-in ones, with the admin's copies and new kits over them. */
  const all = () => {
    const byslug = new Map(builtins.map((k) => [k.slug, { ...structuredClone(k), builtin: true }]));
    for (const k of store?.data.kits || []) {
      if (k.deleted && byslug.has(k.slug)) { byslug.get(k.slug).deleted = true; continue; }
      if (k.deleted) continue;
      byslug.set(k.slug, { ...structuredClone(k), builtin: byslug.has(k.slug), edited: byslug.has(k.slug) });
    }
    // a file that ships with the site is found beside its kit.json (also from the admin's copy of a built-in kit)
    for (const k of byslug.values()) for (const f of k.files || []) if (f.source === "repo") f.path = join(kitsRoot, k.slug, basename(String(f.name)));
    // (the admin's order first, then the newest in the gallery: when it was shown, else when it was made)
    return [...byslug.values()].sort((a, b) => (a.order ?? 99) - (b.order ?? 99) || String(b.publishedAt || b.createdAt || "").localeCompare(String(a.publishedAt || a.createdAt || "")));
  };
  const visible = () => all().filter((k) => k.published !== false && !k.deleted);
  const find = (slug) => all().find((k) => k.slug === slug && !k.deleted) || null;
  const mediaOf = (k, kind) => (k.files || []).find((f) => f.kind === kind);
  const downloads = (k) => (k.files || []).filter((f) => !KINDS[f.kind]?.media);

  // what the visitors did (kept beside the kits, saved now and then)
  // People only, each once a day per kit (and per file): not search engines, link previews, AI or SEO crawlers and other
  // tools (no browser, or one that says it's a bot), not a page a browser loads ahead in case it's clicked, not the
  // admin's own browser (the dashboard marks it), and a download fetched in pieces counts once. (Before 2026-12-28 every
  // request counted, bots and all.)
  const person = (req) => {
    const h = req.headers || {};
    const ua = String(h["user-agent"] || "");
    if (req.method !== "GET" || !/^Mozilla\/5\.0 \(/.test(ua) || BOT_UA.test(ua)) return false;
    // (every browser sends its languages; most tools send none, or "*")
    if (!/[a-z]{2}/i.test(String(h["accept-language"] || ""))) return false;
    if (/prefetch|prerender/i.test(`${h["sec-purpose"] || ""} ${h.purpose || ""}`)) return false;
    return !/(?:^|;\s*)sl_staff=1(?:;|$)/.test(String(h.cookie || ""));
  };
  let seenDay = "";
  const seenToday = new Set();
  const firstToday = (req, ip, what) => {
    const day = new Date(now()).toISOString().slice(0, 10);
    if (day !== seenDay) { seenDay = day; seenToday.clear(); }
    // (kept in memory for the day only, as a hash: no address is stored)
    const id = createHash("sha256").update(`${ip}\n${req.headers?.["user-agent"] || ""}\n${what}`).digest("base64url").slice(0, 22);
    if (seenToday.has(id)) return false;
    if (seenToday.size >= 200000) seenToday.clear(); // (a flood: start again rather than grow)
    seenToday.add(id);
    return true;
  };
  let dirty = false;
  const bump = (slug, field, id) => {
    if (!store) return;
    const s = (store.data.stats[slug] ||= { views: 0, downloads: {} });
    if (field === "views") s.views++;
    else s.downloads[id] = (s.downloads[id] || 0) + 1;
    dirty = true;
  };
  setInterval(() => { if (dirty && store) { dirty = false; Promise.resolve(store.save()).catch(() => {}); } }, 30000).unref?.();

  // ── files ──
  const sign = (slug, id, exp) => createHmac("sha256", secret).update(`${slug}\n${id}\n${exp}`).digest("base64url");
  const signedOk = (slug, id, exp, sig) => {
    if (!(Number(exp) > now()) || typeof sig !== "string") return false;
    const want = Buffer.from(sign(slug, id, exp)), got = Buffer.from(sig);
    return want.length === got.length && timingSafeEqual(want, got);
  };
  async function stream(req, res, f, { download = false } = {}) {
    if (f.source === "link") return send(res, 302, "", "text/plain; charset=utf-8", { location: f.url, "cache-control": "no-store" });
    const size = f.source === "repo" ? (existsSync(f.path) ? statSync(f.path).size : null) : await store.size(f.id);
    if (size == null) return send(res, 404, "Not found.", "text/plain; charset=utf-8");
    // (an uploaded file is never run as a page of this site, even opened on its own)
    const head = { "content-type": typeOf(f.name), "accept-ranges": "bytes", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; sandbox", "cache-control": download ? "private, no-store" : "public, max-age=3600",
      ...(download ? { "content-disposition": `attachment; filename="${String(f.name).replace(/[^\w.-]+/g, "-")}"` } : {}) };
    const rg = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ""));
    let range = null;
    if (rg && !download) {
      const a = rg[1] ? Number(rg[1]) : Math.max(0, size - Number(rg[2])), b = rg[1] && rg[2] ? Math.min(Number(rg[2]), size - 1) : size - 1;
      if (a > b || a >= size) return send(res, 416, "", "text/plain", { "content-range": `bytes */${size}` });
      range = { start: a, end: b };
    }
    res.writeHead(range ? 206 : 200, { ...head, "content-length": range ? range.end - range.start + 1 : size, ...(range ? { "content-range": `bytes ${range.start}-${range.end}/${size}` } : {}) });
    if (req.method === "HEAD") return res.end();
    const src = f.source === "repo" ? createReadStream(f.path, range || {}) : await store.open(f.id, range);
    await pipeline(src, res).catch(() => res.destroy());
  }

  /** What Extract read (DESIGN.md, tokens, Tailwind, CSS variables, a picture, the icon) kept as the kit's files. */
  async function applyResult(k, url, r) {
    const { Readable } = await import("node:stream");
    const putText = async (kind, name, text) => {
      if (!text) return;
      for (const old of k.files.filter((f) => f.kind === kind && f.source === "store")) await store.remove(old.id).catch(() => {});
      k.files = k.files.filter((f) => f.kind !== kind);
      const id = randomBytes(12).toString("base64url");
      const buf = Buffer.isBuffer(text) ? text : Buffer.from(String(text));
      const size = await store.put(id, Readable.from([buf]), maxBytes);
      k.files.push({ id, kind, label: KINDS[kind].label, name, size, access: "free", source: "store", addedAt: new Date(now()).toISOString() });
    };
    k.files ||= [];
    await putText("design-md", `${k.slug}-DESIGN.md`, r.designMd);
    await putText("tokens", `${k.slug}-design-tokens.json`, r.tokens);
    await putText("tailwind", `${k.slug}-tailwind-theme.css`, r.tailwind);
    await putText("css", `${k.slug}-variables.css`, r.css);
    if (r.shot) await putText("poster", `${k.slug}.jpg`, Buffer.from(r.shot, "base64"));
    if (r.logo && !k.files.some((f) => f.kind === "logo")) await putText("logo", `${k.slug}-logo${r.logo.ext}`, r.logo.bytes);
    if (!k.credit?.url) k.credit = { ...(k.credit || {}), url, name: k.credit?.name || clean(r.name, 80) || hostOf(url) };
    // what the measuring found, where the admin hasn't written their own
    // (a second reading replaces its own earlier words and colour, never the admin's)
    const was = k.measured || {}, line = clean(r.tagline, 200), tint = /^#[0-9a-f]{6}$/i.test(r.accent || "") ? r.accent.toLowerCase() : "";
    if (line && (!k.tagline || k.tagline === was.tagline)) k.tagline = line;
    if (tint && (!k.accent || k.accent === was.accent)) k.accent = tint;
    k.measured = { tagline: line || was.tagline || "", accent: tint || was.accent || "" };
    k.made = { ...(k.made || {}), design: r.seconds || 0, at: new Date(now()).toISOString().slice(0, 10) };
    k.updatedAt = new Date(now()).toISOString();
  }

  // ── adding many sites (the Kits tab's queue) ──────────────────────────────────────────────────────────────────────
  // Paste addresses; each becomes a design system entry, hidden until the admin shows it. The queue is worked through
  // by the server (the hosted browser, when the admin starts it) or by `npm run bulk` on the admin's computer (its own
  // Chrome), which claims one address at a time and sends back what it read; this server writes the files.
  const PASTE_MAX = 500, QUEUE_MAX = 5000, LEASE_MS = 5 * 60000;
  const iso = () => new Date(now()).toISOString();
  const queue = () => (store.data.queue ||= []);
  const bulkState = () => (store.data.bulk ||= { run: false, made: 0, bytes: 0 });
  const norm = (u) => { try { const x = new URL(u); return (x.hostname.replace(/^www\./, "") + x.pathname.replace(/\/+$/, "")).toLowerCase(); } catch { return ""; } };
  const taken = (slug) => RESERVED.includes(slug) || builtins.some((b) => b.slug === slug) || store.data.kits.some((k) => k.slug === slug);
  /** A short address for a site: linear.app → linear, docs.acme.co.uk → acme, then the name, then the whole host. */
  const slugFor = (url, name) => {
    const host = hostOf(url);
    const main = /^\d+(\.\d+){3}$/.test(host) ? "" : mainLabel(host);
    const tidy = (t) => String(t || "").toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/[\s_]+/g, "-").replace(/-+/g, "-").slice(0, 60).replace(/^-|-$/g, "");
    const options = [tidy(main), tidy(name), tidy(host.replace(/\./g, "-"))].filter((x) => SLUG.test(x));
    for (const x of options) if (!taken(x)) return x;
    const b = options[0] || "site";
    for (let i = 2; ; i++) { const x = `${b.slice(0, 55)}-${i}`; if (!taken(x)) return x; }
  };
  function addMany(text, category = "") {
    const lines = String(text || "").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
    if (lines.length > PASTE_MAX) throw problem(413, `Up to ${PASTE_MAX} addresses at a time.`);
    const have = new Map();
    for (const k of all()) if (!k.deleted && k.credit?.url) have.set(norm(k.credit.url), "kit");
    for (const q of queue()) have.set(norm(q.url), q);
    const out = { added: 0, already: 0, bad: [] };
    for (const line of lines) {
      const [addr, ...rest] = line.split(/[\s,|]+/);
      const url = httpUrl(/^https?:\/\//i.test(addr) ? addr : `https://${addr}`);
      const host = url ? new URL(url).hostname : "";
      if (!url || (!allowLocal && (!host.includes(".") || /^(localhost|\d+\.\d+\.\d+\.\d+)$/.test(host)))) { if (out.bad.length < 20) out.bad.push(line.slice(0, 80)); continue; }
      const seen = have.get(norm(url));
      if (seen && seen !== "kit" && ["failed", "skipped"].includes(seen.status)) { Object.assign(seen, { status: "queued", tries: 0, error: "", category: clean(rest.join(" ") || category, 40) || seen.category }); out.added++; continue; }
      if (seen) { out.already++; continue; }
      if (queue().length >= QUEUE_MAX) throw problem(413, `The queue holds ${QUEUE_MAX}; clear the finished ones first.`);
      const job = { id: randomBytes(8).toString("base64url"), url, category: clean(rest.join(" ") || category, 40), status: "queued", tries: 0, addedAt: iso() };
      queue().push(job);
      have.set(norm(url), job);
      out.added++;
    }
    return out;
  }
  /** Addresses claimed by a computer that stopped answering go back in the queue. */
  const reclaim = () => {
    for (const q of queue()) if (q.status === "running" && q.by === "computer" && (q.lease || 0) < now()) Object.assign(q, { status: q.tries >= 3 ? "failed" : "queued", error: "The computer working on it stopped answering." });
  };
  const start = (job, by) => Object.assign(job, { status: "running", by, startedAt: iso(), tries: (job.tries || 0) + 1, error: "", ...(by === "computer" ? { lease: now() + LEASE_MS } : {}) });
  const fail = (job, message, status = "failed") => { Object.assign(job, { status, error: clean(message, 300) || "It didn't work.", doneAt: iso() }); delete job.lease; };
  /** The entry for a finished address: a new design system (hidden), or the one it filled before. */
  async function complete(job, r) {
    let k = (job.slug && store.data.kits.find((x) => x.slug === job.slug && !x.deleted)) || store.data.kits.find((x) => !x.deleted && norm(x.credit?.url || "") === norm(job.url)) || null;
    if (!k && builtins.some((b) => norm(b.credit?.url || "") === norm(job.url))) k = own(builtins.find((b) => norm(b.credit?.url || "") === norm(job.url)).slug);
    if (!k) {
      const name = clean(r.name, 80) || hostOf(job.url);
      k = pick({ title: name, kind: "style", published: false, category: job.category || "", credit: { name, url: job.url } }, { slug: slugFor(job.url, r.name), files: [], createdAt: iso(), bulk: true });
      store.data.kits.push(k);
    }
    await applyResult(k, job.url, r);
    if (k.bulk && k.published === false) await review(k).catch(() => {});
    const bytes = (k.files || []).reduce((n, f) => n + (f.source === "store" ? f.size || 0 : 0), 0);
    const b = bulkState();
    b.made = (b.made || 0) + 1;
    b.bytes = (b.bytes || 0) + bytes;
    Object.assign(job, { status: "done", slug: k.slug, doneAt: iso(), error: "" });
    delete job.lease;
  }
  const storageFull = async () => storageLimit > 0 && ((await store.used().catch(() => ({ bytes: 0 }))).bytes || 0) >= storageLimit;
  // the server's own worker: one address at a time, while the admin has it running
  let busy = null;
  async function pump() {
    if (busy || !store || !extract || !bulkState().run) return;
    reclaim();
    const job = queue().find((q) => q.status === "queued");
    if (!job) return;
    if (await storageFull()) {
      Object.assign(bulkState(), { run: false, note: "Paused: the storage is nearly full. Free some space (or raise STYLELIFT_KIT_STORAGE_MB) and start again." });
      await store.save();
      return;
    }
    busy = job;
    start(job, "server");
    await Promise.resolve(store.save()).catch(() => {});
    try {
      const allowed = robots ? await robots(job.url) : { ok: true };
      if (!allowed.ok) fail(job, allowed.reason, allowed.retry ? "failed" : "skipped");
      else await complete(job, await extract(job.url));
    } catch (e) {
      fail(job, e instanceof Error ? e.message : String(e));
    } finally {
      busy = null;
      await Promise.resolve(store.save()).catch(() => {});
      setTimeout(pump, pause).unref?.();
    }
  }
  if (store) {
    // a restart in the middle of one: it goes back in the queue, and the worker carries on if it was running
    for (const q of store.data.queue || []) if (q.status === "running" && q.by === "server") q.status = "queued";
    if (store.data.bulk?.run) setTimeout(pump, resume).unref?.();
  }

  // ── publishing a few a day (the Kits tab's "Publish automatically") ───────────────────────────────────────────────
  // Entries added in bulk wait hidden. With this on, the oldest one that passes the checks is shown every so often:
  // up to perDay a day, spread over the day (UTC), so the gallery grows steadily. One that looks wrong (a block or
  // sign in page, an empty picture, too little measured, another site) waits for the admin; one the admin hid is
  // never shown by this. It runs every few minutes while the server is up, and when a visit wakes it (Render sleeps).
  const DAY = 86400000;
  const publishState = () => (store.data.publish ||= { on: false, perDay: 5, day: "", count: 0, total: 0 });
  /** How many the schedule allows by this time of day: one at midnight, then one every 24 / perDay hours. */
  const due = (p, t) => Math.min(p.perDay, Math.ceil((p.perDay * (Math.floor((t % DAY) / 60000) + 1)) / 1440));
  const waiting = () => store.data.kits.filter((k) => k.bulk && !k.deleted && k.published === false && !k.hold && !k.publishedAt).sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
  /** The last check's findings while the entry hasn't changed since (null: not checked as it is now). */
  const fresh = (k, check = k.check) => (check && check.for === (k.updatedAt || "") ? check.why : null);
  /** What stops an entry being shown unseen (nothing: it's ready), read from its files as they are now. */
  async function review(k) {
    const why = [];
    const file = (kind) => (k.files || []).find((f) => f.kind === kind);
    const missing = ["design-md", "tokens", "css", "tailwind"].filter((kind) => !file(kind));
    if (missing.length) why.push(`Files missing: ${missing.map((kind) => KINDS[kind].label).join(", ")}.`);
    const poster = file("poster");
    if (!poster) why.push("It has no picture.");
    else if (poster.source !== "link" && (poster.size || 0) < EMPTY_SHOT) why.push("The picture looks empty.");
    if (BLOCKED.test(k.title || "")) why.push(`Its name, “${clean(k.title, 60)}”, looks like a block, sign in or error page.`);
    if (file("tokens")) {
      let d = null;
      try { d = JSON.parse(await textOf(file("tokens"))); } catch { /* said below */ }
      if (!d || typeof d !== "object") why.push("Its tokens file can't be read.");
      else {
        const colours = Object.keys(d.color || {}).length, styles = Object.keys(d.typography || {}).length, fonts = Object.keys(d.fontFamily || {}).length;
        if (colours < 3 || styles < 3 || !fonts) why.push(`Too little was measured (${colours} colours, ${styles} text styles, ${fonts} fonts).`);
        else if (!d.color?.primary) why.push("No main button colour was found.");
        const went = d.$extensions?.["org.stylelift"]?.url;
        if (went && k.credit?.url && mainLabel(hostOf(went)) !== mainLabel(hostOf(k.credit.url))) why.push(`It opened ${hostOf(went)} instead of ${hostOf(k.credit.url)}.`);
      }
    }
    k.check = { for: k.updatedAt || "", why, at: iso() };
    dirty = true;
    return why;
  }
  /** The next entry to show: the oldest waiting one that passes the checks (a few files read at a time). */
  async function nextReady(most = 25) {
    let read = 0;
    for (const k of waiting()) {
      if (fresh(k)?.length) continue; // needs a look, until it changes
      if (read++ >= most) return null;
      if (!(await review(k)).length) return k;
    }
    return null;
  }
  async function refreshChecks(most = 60) {
    let n = 0;
    for (const k of waiting()) { if (fresh(k)) continue; if (n++ >= most) break; await review(k); }
  }
  const goLive = (k, by) => Object.assign(k, { published: true, hold: false, publishedAt: k.publishedAt || iso(), shownBy: k.shownBy || by, updatedAt: iso() });
  /** Pages that just went live: search engines that take IndexNow (Bing…) are told, when the server can. */
  function wentLive(slugs) {
    if (!announce || !slugs.length) return;
    const p = publishState();
    Promise.resolve().then(() => announce(slugs.map((s) => `/kits/${s}`)))
      .then((r) => { p.told = { at: iso(), n: slugs.length, ok: !!r?.ok, status: clean(r?.status, 80) }; }, (e) => { p.told = { at: iso(), n: slugs.length, ok: false, status: clean(e instanceof Error ? e.message : e, 80) }; })
      .finally(() => { dirty = true; });
  }
  let ticking = false;
  /** One step of the schedule: shows the next entry when one is due. force: one now, whatever the schedule says. */
  async function tick(force = false) {
    if (!store || ticking) return "";
    const p = publishState();
    if (!force && !p.on) return "";
    ticking = true;
    try {
      const t = now(), day = new Date(t).toISOString().slice(0, 10);
      if (p.day !== day) Object.assign(p, { day, count: 0, shown: 0 });
      if (!force && p.count >= due(p, t)) return "";
      const k = await nextReady();
      if (!k) {
        const note = "Nothing is ready to show: add more sites, or open the ones that need a look.";
        if (!force && p.note !== note) { p.note = note; await store.save(); }
        return "";
      }
      goLive(k, force ? "admin" : "schedule");
      if (!force) { p.count++; p.shown = (p.shown || 0) + 1; p.total = (p.total || 0) + 1; }
      p.last = { slug: k.slug, title: k.title, at: iso() };
      p.note = "";
      await store.save();
      wentLive([k.slug]);
      return k.slug;
    } finally { ticking = false; }
  }
  let woke = 0;
  /** Any visit: a sleeping server catches up with the schedule (at most once a minute). */
  const wake = () => { if (!store || now() - woke < 60000) return; woke = now(); tick().catch((e) => console.error("Publishing: " + (e instanceof Error ? e.message : e))); };
  if (store) setInterval(() => tick().catch((e) => console.error("Publishing: " + (e instanceof Error ? e.message : e))), every).unref?.();
  /** What an entry added in bulk is waiting for, for the admin's table. */
  const autoOf = (k, check) => (k.published !== false ? "shown" : k.hold || k.publishedAt ? "held" : !fresh(k, check) ? "unchecked" : fresh(k, check).length ? "look" : "ready");
  async function publishView() {
    const p = publishState(), t = now();
    const today = p.day === new Date(t).toISOString().slice(0, 10) ? p.shown || 0 : 0; // (shown, not the slots the schedule counted as used when it was turned on)
    const counts = { ready: 0, look: 0, unchecked: 0, held: 0, shown: 0 };
    for (const k of store.data.kits) if (k.bulk && !k.deleted) counts[autoOf(k)]++;
    // when the next one is due: the first minute of the day (UTC) the schedule allows one more
    let next = "";
    if (p.on && counts.ready + counts.unchecked) {
      const midnight = t - (t % DAY);
      const used = p.day === new Date(t).toISOString().slice(0, 10) ? p.count : 0;
      next = new Date(used < p.perDay ? Math.max(t, midnight + Math.floor((used * 1440) / p.perDay) * 60000) : midnight + DAY).toISOString();
    }
    const recent = store.data.kits.filter((k) => k.bulk && !k.deleted && k.published !== false && k.publishedAt).sort((a, b) => String(b.publishedAt).localeCompare(String(a.publishedAt))).slice(0, 6)
      .map((k) => ({ slug: k.slug, title: k.title, at: k.publishedAt, by: k.shownBy || "" }));
    if (counts.unchecked) setTimeout(() => refreshChecks().catch(() => {}), 10);
    return { on: !!p.on, perDay: p.perDay, today, total: p.total || 0, counts, next, note: p.note || "", told: p.told || null, announce: !!announce, recent };
  }
  async function bulkView() {
    reclaim();
    const q = queue();
    const counts = { queued: 0, running: 0, done: 0, failed: 0, skipped: 0 };
    for (const x of q) counts[x.status] = (counts[x.status] || 0) + 1;
    const rank = { running: 0, queued: 1, failed: 2, skipped: 3, done: 4 };
    const items = q.map((x, i) => ({ x, i })).sort((a, b) => rank[a.x.status] - rank[b.x.status] || (a.x.status === "done" ? String(b.x.doneAt).localeCompare(String(a.x.doneAt)) : a.i - b.i)).slice(0, 300).map(({ x }) => ({ id: x.id, url: x.url, category: x.category || "", status: x.status, by: x.by || "", error: x.error || "", slug: x.slug || "", tries: x.tries || 0, at: x.doneAt || x.startedAt || x.addedAt }));
    const b = bulkState();
    const used = await store.used().catch(() => ({ files: 0, bytes: 0 }));
    return { counts, total: q.length, items, run: !!b.run, note: b.note || "", busy: busy?.id || "", server: !!extract, computer: b.computer || null, finish: !!finish, robots: !!robots,
      perSite: b.made ? Math.round(b.bytes / b.made) : 0, storage: { backend: store.backend, bytes: used.bytes || 0, limit: storageLimit } };
  }
  async function handleBulk(req, res, path, readJson) {
    if (path === "/api/admin/kits/many" && req.method === "POST") {
      const body = await readJson();
      const slugs = [...new Set((Array.isArray(body.slugs) ? body.slugs : []).map((x) => String(x)))].slice(0, 1000);
      if (!["show", "hide", "delete"].includes(body.action)) throw problem(400, "Choose show, hide or delete.");
      let n = 0;
      const live = [];
      for (const slug of slugs) {
        const k = find(slug);
        if (!k) continue;
        if (body.action === "delete") {
          const mine = store.data.kits.find((x) => x.slug === slug);
          for (const f of mine?.files || []) if (f.source === "store") await store.remove(f.id).catch(() => {});
          store.data.kits = store.data.kits.filter((x) => x.slug !== slug);
          if (k.builtin) store.data.kits.push({ slug, deleted: true });
        } else if (body.action === "show") {
          const mine = own(slug);
          if (mine.published === false) { goLive(mine, "admin"); live.push(slug); }
        } else {
          // hidden by the admin: the schedule leaves it alone from now on
          Object.assign(own(slug), { published: false, hold: true, updatedAt: iso() });
        }
        n++;
      }
      await store.save();
      wentLive(live);
      return send(res, 200, { ...(await adminView()), changed: n });
    }
    if (path === "/api/admin/kits/publish" && req.method === "GET") return send(res, 200, await publishView(), undefined, { "cache-control": "no-store" });
    if (path === "/api/admin/kits/publish" && req.method === "POST") {
      const body = await readJson();
      const p = publishState(), t = now(), day = new Date(t).toISOString().slice(0, 10);
      if (body.perDay !== undefined) {
        const n = Math.round(Number(body.perDay));
        if (!(n >= 1 && n <= 50)) throw problem(400, "Between 1 and 50 a day.");
        p.perDay = n;
      }
      if (body.on !== undefined) {
        // turned on: the first one now, the rest on the schedule (not the whole day's at once)
        if (body.on && !p.on) { if (p.day !== day) Object.assign(p, { day, count: 0, shown: 0 }); p.count = Math.max(p.count, due(p, t) - 1); }
        p.on = !!body.on;
        p.note = "";
      }
      await store.save();
      if (p.on) setTimeout(() => tick().catch(() => {}), 50);
      return send(res, 200, await publishView());
    }
    if (path === "/api/admin/kits/publish/next" && req.method === "POST") {
      const slug = await tick(true);
      if (!slug) throw problem(409, "Nothing is ready to show. Entries that need a look wait for you.");
      return send(res, 200, { ...(await publishView()), slug });
    }
    if (path === "/api/admin/kits/bulk" && req.method === "GET") return send(res, 200, await bulkView(), undefined, { "cache-control": "no-store" });
    if (path === "/api/admin/kits/bulk" && req.method === "POST") {
      const body = await readJson(400000);
      const added = addMany(body.text, clean(body.category, 40));
      await store.save();
      if (added.added) setTimeout(pump, 50);
      return send(res, 200, { ...(await bulkView()), added });
    }
    if (path === "/api/admin/kits/bulk/run" && req.method === "POST") {
      const body = await readJson();
      if (body.run && !extract) throw problem(503, "The server needs the hosted browser (BROWSERLESS_TOKEN) for this. Run it on your computer instead: npm run bulk.");
      Object.assign(bulkState(), { run: !!body.run, note: "" });
      await store.save();
      if (body.run) setTimeout(pump, 50);
      return send(res, 200, await bulkView());
    }
    if (path === "/api/admin/kits/bulk/clear" && req.method === "POST") {
      const body = await readJson();
      const which = ["done", "failed", "skipped", "queued"].includes(body.which) ? body.which : "done";
      store.data.queue = queue().filter((q) => (which === "failed" ? !["failed", "skipped"].includes(q.status) : q.status !== which));
      await store.save();
      return send(res, 200, await bulkView());
    }
    if (path === "/api/admin/kits/bulk/retry" && req.method === "POST") {
      for (const q of queue()) if (q.status === "failed") Object.assign(q, { status: "queued", tries: 0, error: "" });
      await store.save();
      setTimeout(pump, 50);
      return send(res, 200, await bulkView());
    }
    // the computer's side: one address at a time, and what it read
    if (path === "/api/admin/kits/bulk/claim" && req.method === "POST") {
      const body = await readJson();
      if (!finish) throw problem(503, "This server can't take results from a computer.");
      reclaim();
      bulkState().computer = { seen: iso(), name: clean(body.name, 60) };
      if (await storageFull()) { await store.save(); return send(res, 200, { job: null, left: 0, stop: "The storage is nearly full. Free some space (or raise STYLELIFT_KIT_STORAGE_MB) first." }); }
      const job = queue().find((q) => q.status === "queued");
      if (job) start(job, "computer");
      await store.save();
      return send(res, 200, { job: job ? { id: job.id, url: job.url } : null, left: queue().filter((q) => q.status === "queued").length });
    }
    const m = /^\/api\/admin\/kits\/bulk\/([\w-]{6,40})(\/result)?$/.exec(path);
    if (m && req.method === "POST") {
      const job = queue().find((q) => q.id === m[1]);
      if (!job) throw problem(404, "That address isn't in the queue any more.");
      if (m[2]) {
        if (job.status === "done") throw problem(409, "That one is done already.");
        const body = await readJson(12e6);
        if (body.skipped) fail(job, body.skipped, "skipped");
        else if (body.error || !body.capture) fail(job, body.error || "Nothing came back.");
        else {
          try { await complete(job, await finish(job.url, body.capture)); }
          catch (e) { fail(job, e instanceof Error ? e.message : String(e)); }
        }
        bulkState().computer = { ...(bulkState().computer || {}), seen: iso() };
        await store.save();
        return send(res, 200, { status: job.status, slug: job.slug || "", error: job.error || "" });
      }
      const body = await readJson();
      if (body.action === "remove") store.data.queue = queue().filter((q) => q !== job || job === busy);
      else if (body.action === "retry" && job !== busy) Object.assign(job, { status: "queued", tries: 0, error: "" });
      await store.save();
      if (body.action === "retry") setTimeout(pump, 50);
      return send(res, 200, await bulkView());
    }
    return send(res, 404, { error: "Not found." });
  }

  // ── the admin's side ──
  const pick = (body, k = {}) => {
    const out = { ...k };
    for (const [key, n] of [["title", 80], ["tagline", 200], ["category", 40], ["accent", 9], ["summary", 600]]) if (body[key] !== undefined) out[key] = clean(body[key], n);
    for (const key of ["prompt", "guide", "notes"]) if (body[key] !== undefined) out[key] = String(body[key] ?? "").slice(0, 20000);
    if (body.kind !== undefined) out.kind = body.kind === "style" ? "style" : "kit";
    if (body.tags !== undefined) out.tags = (Array.isArray(body.tags) ? body.tags : String(body.tags).split(",")).map((t) => clean(t, 30)).filter(Boolean).slice(0, 8);
    if (body.published !== undefined) out.published = !!body.published;
    if (body.featured !== undefined) out.featured = !!body.featured;
    if (body.order !== undefined) out.order = Math.max(0, Math.min(999, Number(body.order) || 0));
    if (body.accent !== undefined && out.accent && !/^#[0-9a-f]{3,8}$/i.test(out.accent)) out.accent = "";
    if (body.credit !== undefined) {
      const c = body.credit || {};
      out.credit = { name: clean(c.name, 80), by: clean(c.by, 160), url: httpUrl(c.url), source: httpUrl(c.source), license: clean(c.license, 60), licenseUrl: httpUrl(c.licenseUrl), note: clean(c.note, 400) };
    }
    if (body.made !== undefined) {
      const m = body.made || {};
      out.made = { exports: Object.fromEntries(Object.entries(m.exports || {}).filter(([f]) => KINDS[f] || f === "elementor").map(([f, v]) => [f, { seconds: Math.max(0, Math.round(Number(v?.seconds) || 0)) }])), design: Math.max(0, Math.round(Number(m.design) || 0)), note: clean(m.note, 400), at: clean(m.at, 30) };
    }
    if (out.kind === "style") out.files = (out.files || []).filter((f) => !KINDS[f.kind]?.code);
    out.updatedAt = new Date(now()).toISOString();
    return out;
  };
  /** The admin's own copy of a kit (made from the built-in one the first time it's changed). */
  const own = (slug) => {
    let k = store.data.kits.find((x) => x.slug === slug && !x.deleted);
    if (k) return k;
    const b = builtins.find((x) => x.slug === slug);
    if (!b) return null;
    store.data.kits = store.data.kits.filter((x) => x.slug !== slug);
    k = structuredClone(b);
    k.files = (k.files || []).map(({ path, ...f }) => f);
    store.data.kits.push(k);
    return k;
  };
  /** Links to a hidden entry's pictures for the admin's page (the public can't open them), good for six hours. */
  const previews = (k) => {
    const exp = now() + 6 * 3600000;
    return Object.fromEntries((k.files || []).filter((f) => KINDS[f.kind]?.media && f.source !== "link").map((f) => {
      const id = f.id || f.name;
      return [f.kind, `/kits/${k.slug}/media/${encodeURIComponent(id)}?exp=${exp}&sig=${sign(k.slug, `media:${id}`, exp)}`];
    }));
  };
  const adminView = async () => ({
    statsSince: store?.data.statsSince || null,
    kits: all().map(({ check, ...k }) => ({ ...k, files: (k.files || []).map(({ path, ...f }) => f), stats: store?.data.stats[k.slug] || { views: 0, downloads: {} }, ...(k.bulk ? { auto: autoOf(k, check), why: fresh(k, check) || [] } : {}), ...(k.published === false || k.deleted ? { preview: previews(k) } : {}) })),
    storage: store ? { backend: store.backend, ...(await store.used().catch(() => ({ files: 0, bytes: 0 }))) } : null,
    extract: !!extract,
    kinds: Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, { label: v.label, code: !!v.code, media: !!v.media }])),
    maxBytes,
  });

  async function handleAdmin(req, res, path, ip) {
    if (!accounts.isAdmin(req, ip)) throw problem(401, "Admin access wasn't accepted.");
    if (!store) throw problem(503, "Kits need storage: set MONGODB_URI on Render (or run with a data folder).");
    const readJson = async (most = 200000) => { const parts = []; let n = 0; for await (const c of req) { n += c.length; if (n > most) throw problem(413, "Too large."); parts.push(c); } try { return JSON.parse(Buffer.concat(parts).toString("utf8") || "{}"); } catch { throw problem(400, "Bad request."); } };
    if (path === "/api/admin/kits/many" || path.startsWith("/api/admin/kits/bulk") || path === "/api/admin/kits/publish" || path === "/api/admin/kits/publish/next") return handleBulk(req, res, path, readJson);
    if (path === "/api/admin/kits" && req.method === "GET") return send(res, 200, await adminView(), undefined, { "cache-control": "no-store" });
    // every kit's views and downloads back to zero, counted again from now (today's visitors count afresh too)
    if (path === "/api/admin/kits/stats" && req.method === "POST") {
      const body = await readJson();
      if (body.action !== "reset") throw problem(400, "Bad request.");
      store.data.stats = {};
      store.data.statsSince = new Date(now()).toISOString();
      seenToday.clear();
      dirty = false;
      await store.save();
      return send(res, 200, await adminView());
    }
    if (path === "/api/admin/kits" && req.method === "POST") {
      const body = await readJson();
      const slug = clean(body.slug, 60).toLowerCase();
      if (!SLUG.test(slug)) throw problem(400, "The address name: lower-case letters, numbers and dashes (like acme-saas).");
      if (find(slug) || RESERVED.includes(slug)) throw problem(409, "A kit already has that address.");
      store.data.kits = store.data.kits.filter((x) => x.slug !== slug);
      store.data.kits.push(pick({ title: slug, published: false, kind: "kit", ...body }, { slug, files: [], createdAt: new Date(now()).toISOString() }));
      await store.save();
      return send(res, 201, await adminView());
    }
    let m = /^\/api\/admin\/kits\/([a-z0-9-]+)$/.exec(path);
    if (m && req.method === "POST") {
      const body = await readJson();
      const slug = m[1];
      if (body.action === "delete") {
        const k = find(slug);
        if (!k) throw problem(404, "No such kit.");
        const mine = store.data.kits.find((x) => x.slug === slug);
        for (const f of mine?.files || []) if (f.source === "store") await store.remove(f.id).catch(() => {});
        store.data.kits = store.data.kits.filter((x) => x.slug !== slug);
        if (k.builtin) store.data.kits.push({ slug, deleted: true }); // a built-in one stays in the code: hidden
        await store.save();
        return send(res, 200, await adminView());
      }
      if (body.action === "restore") {
        const mine = store.data.kits.find((x) => x.slug === slug);
        for (const f of mine?.files || []) if (f.source === "store") await store.remove(f.id).catch(() => {});
        store.data.kits = store.data.kits.filter((x) => x.slug !== slug);
        await store.save();
        return send(res, 200, await adminView());
      }
      const k = own(slug);
      if (!k) throw problem(404, "No such kit.");
      const had = k.files || [], wasShown = k.published !== false;
      Object.assign(k, pick(body, k));
      let live = false;
      if (body.published !== undefined && k.published === false && wasShown) k.hold = true; // hidden by the admin: the schedule leaves it alone
      else if (k.published !== false && !wasShown) { goLive(k, "admin"); live = true; }
      // (files a change dropped, like code when it became a design system, leave storage too)
      for (const f of had) if (f.source === "store" && !k.files.includes(f)) await store.remove(f.id).catch(() => {});
      await store.save();
      if (live) wentLive([slug]);
      return send(res, 200, await adminView());
    }
    m = /^\/api\/admin\/kits\/([a-z0-9-]+)\/files$/.exec(path);
    if (m && req.method === "PUT") {
      const k = own(m[1]);
      if (!k) throw problem(404, "No such kit.");
      const q = new URL(req.url, "http://x").searchParams;
      const kind = KINDS[q.get("kind")] ? q.get("kind") : "other";
      if (k.kind === "style" && KINDS[kind].code) throw problem(400, "A design system entry shares the design system only, never the site's code or files.");
      const name = clean(q.get("name") || `${k.slug}-${kind}${KINDS[kind].ext}`, 120).replace(/[^\w.-]+/g, "-");
      // too big by its own account: read and dropped, then refused (so the answer arrives rather than a cut connection)
      if (Number(req.headers["content-length"]) > maxBytes) {
        await new Promise((r) => { req.on("end", r); req.on("error", r); req.resume(); });
        throw problem(413, `That file is over ${Math.round(maxBytes / 1e6)} MB. Link it instead.`);
      }
      const id = randomBytes(12).toString("base64url");
      const size = await store.put(id, req, maxBytes);
      if (KINDS[kind].media) { for (const old of (k.files || []).filter((f) => f.kind === kind)) if (old.source === "store") await store.remove(old.id).catch(() => {}); k.files = (k.files || []).filter((f) => f.kind !== kind); }
      (k.files ||= []).push({ id, kind, label: clean(q.get("label") || KINDS[kind].label, 80), name, size, access: ACCESS.includes(q.get("access")) ? q.get("access") : "free", source: "store", addedAt: new Date(now()).toISOString() });
      k.updatedAt = new Date(now()).toISOString();
      await store.save();
      return send(res, 201, await adminView());
    }
    if (m && req.method === "POST") {
      const k = own(m[1]);
      if (!k) throw problem(404, "No such kit.");
      const body = await readJson();
      const kind = KINDS[body.kind] ? body.kind : "other";
      if (k.kind === "style" && KINDS[kind].code) throw problem(400, "A design system entry shares the design system only, never the site's code or files.");
      const url = httpUrl(body.url);
      if (!url || !url.startsWith("https://")) throw problem(400, "Link to the file with an https:// address.");
      if (KINDS[kind].media) k.files = (k.files || []).filter((f) => f.kind !== kind);
      (k.files ||= []).push({ id: randomBytes(12).toString("base64url"), kind, label: clean(body.label || KINDS[kind].label, 80), name: clean(body.name || `${k.slug}-${kind}${KINDS[kind].ext}`, 120), size: Math.max(0, Number(body.size) || 0), access: ACCESS.includes(body.access) ? body.access : "free", source: "link", url, addedAt: new Date(now()).toISOString() });
      await store.save();
      return send(res, 201, await adminView());
    }
    m = /^\/api\/admin\/kits\/([a-z0-9-]+)\/files\/([\w-]+)$/.exec(path);
    if (m && req.method === "POST") {
      const k = own(m[1]);
      const f = k?.files?.find((x) => x.id === m[2] || x.name === m[2]);
      if (!f) throw problem(404, "No such file.");
      const body = await readJson();
      if (body.remove) {
        if (f.source === "store") await store.remove(f.id).catch(() => {});
        k.files = k.files.filter((x) => x !== f);
      } else {
        if (body.label !== undefined) f.label = clean(body.label, 80) || f.label;
        if (ACCESS.includes(body.access)) f.access = body.access;
        if (KINDS[body.kind] && !(k.kind === "style" && KINDS[body.kind].code)) f.kind = body.kind;
      }
      await store.save();
      return send(res, 200, await adminView());
    }
    m = /^\/api\/admin\/kits\/([a-z0-9-]+)\/extract$/.exec(path);
    if (m && req.method === "POST") {
      if (!extract) throw problem(503, "Extract needs the hosted browser: set BROWSERLESS_TOKEN on the server.");
      const k = own(m[1]);
      if (!k) throw problem(404, "No such kit.");
      const body = await readJson();
      const url = httpUrl(body.url);
      if (!url) throw problem(400, "Paste the site's address (https://…).");
      const r = await extract(url);
      await applyResult(k, url, r);
      await store.save();
      return send(res, 200, await adminView());
    }
    return send(res, 404, { error: "Not found." });
  }

  // ── reading a text file of a kit (DESIGN.md, tokens…) for its page; kept for a while ──
  const textCache = new Map();
  async function textOf(f, max = 400000) {
    if (!f || f.source === "link") return "";
    const key = f.source === "repo" ? f.path : f.id;
    const hit = textCache.get(key);
    if (hit && now() - hit.at < 300000) return hit.text;
    let text = "";
    try {
      if (f.source === "repo") text = readFileSync(f.path, "utf8").slice(0, max);
      else { const parts = []; let n = 0; for await (const c of await store.open(f.id)) { parts.push(c); n += c.length; if (n > max) break; } text = Buffer.concat(parts).toString("utf8").slice(0, max); }
    } catch { text = ""; }
    textCache.set(key, { text, at: now() });
    return text;
  }

  async function handle(req, res, path, ip) {
    try {
      if (path.startsWith("/api/admin/kits")) return (await handleAdmin(req, res, path, ip)), true;
      if ((req.method === "GET" || req.method === "HEAD") && (path === "/kits" || path === "/kits/")) return send(res, 200, await listPage(), "text/html; charset=utf-8", render.headers), true;
      let m = /^\/kits\/([a-z0-9-]+)\/?$/.exec(path);
      if (m && (req.method === "GET" || req.method === "HEAD")) {
        const k = visible().find((x) => x.slug === m[1]);
        if (!k) return false; // the site's own 404
        if (person(req) && firstToday(req, ip, k.slug)) bump(k.slug, "views");
        return send(res, 200, await kitPage(k), "text/html; charset=utf-8", render.headers), true;
      }
      m = /^\/kits\/([a-z0-9-]+)\/media\/([\w.-]+)$/.exec(path);
      if (m && (req.method === "GET" || req.method === "HEAD")) {
        // (a hidden entry's pictures too, for the admin's page only: by a link signed for a few hours)
        const q = new URL(req.url || "/", "http://x").searchParams;
        const k = visible().find((x) => x.slug === m[1]) || (q.get("sig") && signedOk(m[1], `media:${m[2]}`, q.get("exp"), q.get("sig")) ? find(m[1]) : null);
        const f = k?.files?.find((x) => (x.id === m[2] || x.name === m[2]) && KINDS[x.kind]?.media);
        if (!f) return send(res, 404, "Not found.", "text/plain; charset=utf-8"), true;
        return (await stream(req, res, f)), true;
      }
      m = /^\/kits\/([a-z0-9-]+)\/files\/([\w.-]+)$/.exec(path);
      if (m && (req.method === "GET" || req.method === "HEAD")) {
        // (a hidden entry's files too, for the admin's key: to check them before showing it)
        const k = visible().find((x) => x.slug === m[1]) || (req.headers?.authorization && accounts.isAdmin(req, ip) ? find(m[1]) : null);
        const f = k && downloads(k).find((x) => x.id === m[2] || x.name === m[2]);
        if (!f) return send(res, 404, "Not found.", "text/plain; charset=utf-8"), true;
        const q = new URL(req.url, "http://x").searchParams;
        if (f.access !== "free" && !signedOk(k.slug, f.id || f.name, q.get("exp"), q.get("sig"))) {
          return send(res, 303, "", "text/plain; charset=utf-8", { location: `/kits/${k.slug}?need=${f.access}#downloads`, "cache-control": "no-store" }), true;
        }
        const range = String(req.headers?.range || "");
        if (person(req) && (!range || /^bytes=0-/.test(range)) && firstToday(req, ip, `${k.slug}\n${f.id || f.name}`)) bump(k.slug, "downloads", f.id || f.name);
        return (await stream(req, res, f, { download: true })), true;
      }
      m = /^\/api\/kits\/([a-z0-9-]+)\/files\/([\w.-]+)\/link$/.exec(path);
      if (m && req.method === "POST") {
        const k = visible().find((x) => x.slug === m[1]);
        const f = k && downloads(k).find((x) => x.id === m[2] || x.name === m[2]);
        if (!f) return send(res, 404, { error: "No such file." }), true;
        const id = accounts.find(req);
        const a = id && ledger ? await ledger.account(id).catch(() => null) : null;
        if (f.access !== "free" && !a?.email) return send(res, 401, { error: "Sign in with your email to download this file. It's free.", code: "signin" }), true;
        if (f.access === "pro" && !["pro", "team"].includes(a?.plan)) return send(res, 402, { error: "This file comes with StyleLift Pro.", code: "pro" }), true;
        const exp = now() + 5 * 60000, fid = f.id || f.name;
        return send(res, 200, { url: `/kits/${k.slug}/files/${encodeURIComponent(fid)}?exp=${exp}&sig=${sign(k.slug, fid, exp)}` }, undefined, { "cache-control": "no-store" }), true;
      }
      return false;
    } catch (e) {
      if (!res.headersSent) send(res, e.status || 500, { error: e.status ? e.message : "Something went wrong with the kits." });
      if (!e.status) console.error("kits:", e);
      return true;
    }
  }

  // ── the pages ──────────────────────────────────────────────────────────────────────────────────────────────────────
  const media = (k, kind) => { const f = mediaOf(k, kind); return f ? `/kits/${k.slug}/media/${encodeURIComponent(f.id || f.name)}` : ""; };
  const FORMAT_ICONS = { html: "{{icon:code}}", react: "{{brand:react}}", nextjs: "{{brand:nextdotjs}}", wordpress: "{{brand:wordpress}}", figma: "{{brand:figma}}" };
  const kindChip = (k) => (k.kind === "style" ? "Design system" : "Full kit");
  const byLine = (k) => k.credit?.by || k.credit?.name || hostOf(k.credit?.url || "");
  /** The site's own mark (its logo or favicon), else its first letter. */
  const mark = (k, cls) => { const u = media(k, "logo"); return u ? `<img class="${cls}" src="${u}" alt="" width="40" height="40" loading="lazy" decoding="async">` : `<span class="${cls} mono" aria-hidden="true">${esc((k.credit?.name || k.title || "?").slice(0, 1).toUpperCase())}</span>`; };
  const card = (k) => {
    const formats = downloads(k).map((f) => f.kind).filter((x, i, a) => a.indexOf(x) === i);
    const icons = formats.filter((f) => FORMAT_ICONS[f]).map((f) => `<span class="kc-f" title="${esc(KINDS[f].label)}">${FORMAT_ICONS[f]}</span>`).join("");
    const extra = formats.includes("design-md") ? `<span class="kc-f kc-md" title="DESIGN.md">MD</span>` : "";
    const video = media(k, "video"), poster = media(k, "poster");
    return `<a class="kit-card" href="/kits/${esc(k.slug)}" data-kind="${esc(k.kind || "kit")}" data-cat="${esc((k.category || "").toLowerCase())}" style="--accent-k:${esc(k.accent || "#6e8bff")}">
  <div class="kc-media">${poster ? `<img src="${poster}" alt="" loading="lazy" decoding="async" width="1280" height="800">` : `<div class="kc-blank"></div>`}${video ? `<video muted loop playsinline preload="none" data-src="${video}" aria-hidden="true"></video>` : ""}<span class="kc-kind">${esc(kindChip(k))}</span>${video ? `<span class="kc-play" aria-hidden="true">{{icon:play}}</span>` : ""}</div>
  <div class="kc-body"><div class="kc-top"><h3>${esc(k.title)}</h3>${k.category ? `<span class="kc-cat">${esc(k.category)}</span>` : ""}</div>
  <p>${esc(k.tagline || "")}</p>
  <div class="kc-foot"><span class="kc-formats">${icons}${extra}</span><span class="kc-by">${mark(k, "kc-logo")}<span class="kc-name">${esc(byLine(k))}</span></span></div></div>
</a>`;
  };

  async function listPage() {
    const kits = visible();
    const cats = [...new Set(kits.map((k) => k.category).filter(Boolean))];
    const full = kits.filter((k) => k.kind !== "style").length, styles = kits.filter((k) => k.kind === "style").length;
    const chips = [`<button type="button" class="kf on" data-f="all" aria-pressed="true">All <i>${kits.length}</i></button>`,
      full ? `<button type="button" class="kf" data-f="kit" aria-pressed="false">Full kits <i>${full}</i></button>` : "",
      styles ? `<button type="button" class="kf" data-f="style" aria-pressed="false">Design systems <i>${styles}</i></button>` : "",
      ...cats.map((c) => `<button type="button" class="kf" data-f="cat:${esc(c.toLowerCase())}" aria-pressed="false">${esc(c)}</button>`)].join("");
    const grid = kits.length ? kits.map(card).join("\n") : `<p class="kits-empty">The first kits are on their way.</p>`;
    const body = `<link rel="stylesheet" href="/assets/kits.css">
<script src="/assets/kits.js" defer></script>
<section class="kits-hero">
  <div class="kh-glow" aria-hidden="true"></div>
  <div class="wrap">
    <span class="chip" data-reveal>{{icon:sparkles}}Free kits, made with StyleLift</span>
    <h1 class="h1" data-reveal style="--d:.06s">Beautiful sites, <span class="grad">ready to make yours</span></h1>
    <p class="lead" data-reveal style="--d:.12s">Full kits come as code in HTML, React and Next.js, a WordPress template, Figma layers and a DESIGN.md. Design systems give your AI tools the colours, type and spacing measured on a real site. All free, and all credited.</p>
    <div class="kh-proof" data-reveal style="--d:.18s"><span><b>${kits.length}</b> ${kits.length === 1 ? "kit" : "kits"}</span><span><b>7</b> formats in a full kit</span><span><b>0</b> lines written by hand</span></div>
  </div>
</section>
<section class="section tight kits-list">
  <div class="wrap">
    <div class="kits-filters" role="toolbar" aria-label="Show">${chips}</div>
    <div class="kits-grid" id="kits-grid">
${grid}
      <aside class="kit-card kit-own" data-kind="all" data-cat="">
        <div class="ko-in"><span class="ko-ic">{{icon:wand-sparkles}}</span><h3>Make a kit from your own site</h3><p>Open any page you own in Chrome and StyleLift lifts it into the same seven formats, in about a minute.</p>
        <div class="ko-cta"><a class="btn primary" href="/get-started" data-store-link>{{icon:googlechrome}}Add to Chrome</a><a class="btn light" href="/#try">Try it free {{icon:chevron-right}}</a></div></div>
      </aside>
    </div>
  </div>
</section>
${closing("Lift the next one yourself", "Point StyleLift at a page you own and get the same kit: code, WordPress, Figma and DESIGN.md.")}`;
    return render.page("kits", { title: "Free website kits: code, Figma and WordPress | StyleLift", description: "Free landing pages as HTML, React, Next.js, Elementor for WordPress and Figma layers, plus design systems measured on real sites as a DESIGN.md for your AI tools.", page: "kits", image: kits[0] ? media(kits[0], "poster") : undefined, crumb: "Kits" }, body);
  }

  const closing = (title, text) => `<section class="section tight">
  <div class="wrap">
    <div class="final" data-reveal="scale">
      <div class="final-mark"><img src="/assets/mark.png" alt="" width="46" height="46" loading="lazy" decoding="async"></div>
      <h2 class="h2">${esc(title)}</h2>
      <p class="lead">${esc(text)}</p>
      <div class="ctas"><a class="btn primary lg" href="/get-started" data-store-link>{{icon:googlechrome}}Add to Chrome</a><a class="btn ghost lg" href="/#try">Try it free {{icon:chevron-right}}</a></div>
      <div class="assure"><span>{{icon:ph-gift}}Free to start</span><span>{{icon:ph-browser}}Runs in your browser</span><span>{{icon:ph-user-circle-minus}}No account needed to try</span></div>
    </div>
  </div>
</section>`;

  /** Colours and fonts from the design tokens (StyleLift's JSON), for the swatches on the page. */
  const swatches = (tokensText) => {
    let t;
    try { t = JSON.parse(tokensText); } catch { return { colors: [], fonts: [] }; }
    const colors = [], fonts = [];
    const walk = (o, trail) => {
      if (!o || typeof o !== "object" || colors.length > 40) return;
      for (const [key, v] of Object.entries(o)) {
        if (key === "$extensions") continue; // components and notes, not the palette
        // a StyleLift token says "Name: role" in its description; older files only have the path
        const named = v && typeof v === "object" && typeof v.$description === "string" && /^([^:]{1,40}):/.exec(v.$description);
        const name = named ? named[1].trim() : [...trail, key].join(" ");
        const val = typeof v === "string" ? v : v && typeof v === "object" && typeof (v.$value ?? v.value) === "string" ? (v.$value ?? v.value) : null;
        if (val && /^(#[0-9a-f]{3,8}|rgba?\([^)]*\)|hsla?\([^)]*\)|oklch\([^)]*\))$/i.test(val.trim()) && !colors.some((c) => c.value === val.trim())) colors.push({ name, value: val.trim() });
        else if (val && /font|family/i.test([...trail, key].join(" ")) && !/size|weight|height|spacing/i.test([...trail, key].join(" ")) && fonts.length < 6 && !fonts.includes(val)) fonts.push(val.split(",")[0].replace(/["']/g, "").trim());
        else if (v && typeof v === "object") walk(v, [...trail, key]);
      }
    };
    walk(t, []);
    return { colors: colors.slice(0, 16), fonts: [...new Set(fonts)].filter(Boolean).slice(0, 4) };
  };
  /** A small, safe Markdown (headings, lists, code, links, bold): escaped first, then marked up. */
  const md = (text) => {
    const lines = esc(text).split("\n"), out = [];
    let list = false, code = false;
    const inline = (s) => s.replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>").replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" rel="nofollow noopener" target="_blank">$1</a>');
    for (const l of lines) {
      if (/^```/.test(l)) { out.push(code ? "</code></pre>" : "<pre><code>"); code = !code; continue; }
      if (code) { out.push(l); continue; }
      if (/^\s*[-*] /.test(l)) { if (!list) { out.push("<ul>"); list = true; } out.push(`<li>${inline(l.replace(/^\s*[-*] /, ""))}</li>`); continue; }
      if (list) { out.push("</ul>"); list = false; }
      const h = /^(#{1,4}) (.*)$/.exec(l);
      if (h) out.push(`<h${Math.min(4, h[1].length + 2)}>${inline(h[2])}</h${Math.min(4, h[1].length + 2)}>`);
      else if (l.trim()) out.push(`<p>${inline(l)}</p>`);
    }
    if (list) out.push("</ul>");
    if (code) out.push("</code></pre>");
    return out.join("\n");
  };

  async function kitPage(k) {
    const files = downloads(k);
    const video = media(k, "video"), poster = media(k, "poster");
    const style = k.kind === "style";
    const texts = {};
    for (const kind of ["design-md", "tokens", "tailwind", "css", "prompt", "guide"]) texts[kind] = await textOf(files.find((f) => f.kind === kind));
    const { colors, fonts } = swatches(texts.tokens);
    const badge = (a) => (a === "pro" ? `<span class="kd-acc pro">Pro</span>` : a === "signin" ? `<span class="kd-acc">Free with sign-in</span>` : `<span class="kd-acc free">Free</span>`);
    const fileRows = files.map((f) => `<li class="kd-file" data-kind="${esc(f.kind)}">
      <span class="kd-ic">${FORMAT_ICONS[f.kind] || (f.kind === "design-md" ? "{{icon:file-text}}" : f.kind === "prompt" ? "{{icon:wand-sparkles}}" : f.kind === "guide" ? "{{icon:book-open}}" : "{{icon:file}}")}</span>
      <span class="kd-txt"><b>${esc(f.label || KINDS[f.kind]?.label || "File")}</b><small>${esc(KINDS[f.kind]?.about || "")}</small></span>
      <span class="kd-meta">${badge(f.access)}<small>${esc(sizeText(f.size))}</small></span>
      <a class="btn sm ${f.access === "free" ? "dark" : "primary"} kd-get" href="/kits/${esc(k.slug)}/files/${encodeURIComponent(f.id || f.name)}" data-access="${esc(f.access)}" data-file="${esc(f.id || f.name)}" download>{{icon:download}}<span>Download</span></a>
    </li>`).join("\n");
    const ex = k.made?.exports || {};
    const steps = [
      ["Opened the page in Chrome", "StyleLift read it at desktop, tablet and phone sizes, with its fonts, pictures and motion.", null],
      ...[["html", "HTML and CSS"], ["react", "React"], ["nextjs", "Next.js"], ["elementor", "WordPress (Elementor)"], ["wordpress", "WordPress (Elementor)"], ["figma", "Figma layers"]]
        .filter(([f]) => ex[f]?.seconds).map(([f, name]) => [`Exported ${name}`, "", ex[f].seconds]),
      ...(k.made?.design ? [["Measured the design system", "Colours, type, spacing, radii, shadows and components, written as DESIGN.md, tokens, Tailwind and CSS.", k.made.design]] : []),
    ];
    const total = steps.reduce((n, s) => n + (s[2] || 0), 0);
    const madeList = steps.map(([t, d, s], i) => `<li style="--i:${i}"><span class="km-n">${i + 1}</span><div><b>${esc(t)}</b>${d ? `<small>${esc(d)}</small>` : ""}</div>${s ? `<span class="km-t">${esc(seconds(s))}</span>` : ""}</li>`).join("");
    const designTabs = [["design-md", "DESIGN.md"], ["tailwind", "Tailwind v4"], ["css", "CSS variables"], ["tokens", "Design tokens"]].filter(([kind]) => texts[kind]);
    const c = k.credit || {};
    const more = visible().filter((x) => x.slug !== k.slug).slice(0, 3);
    const body = `<link rel="stylesheet" href="/assets/kits.css">
<script src="/assets/kits.js" defer></script>
<section class="kit-hero" style="--accent-k:${esc(k.accent || "#6e8bff")}">
  <div class="kh-glow" aria-hidden="true"></div>
  <div class="wrap">
    <nav class="kit-crumbs" aria-label="Breadcrumb"><a href="/kits">Kits</a><span aria-hidden="true">/</span><span>${esc(k.title)}</span></nav>
    <div class="kit-head">
      <div>
        <span class="chip">${style ? "{{icon:palette}}" : "{{icon:package}}"}${esc(kindChip(k))}${k.category ? ` · ${esc(k.category)}` : ""}</span>
        <h1 class="h1">${esc(k.title)}</h1>
        <p class="lead">${esc(k.tagline || "")}</p>
        <p class="kit-by">${style ? "Design system of" : "Original design by"} <b>${esc(byLine(k))}</b>${c.url ? ` · <a href="${esc(c.url)}" rel="nofollow noopener" target="_blank">${esc(hostOf(c.url))} {{icon:arrow-up-right}}</a>` : ""}${c.license && !style ? ` · ${esc(c.license)} license` : ""}</p>
      </div>
      <div class="kit-cta">
        <a class="btn primary lg" href="#downloads">{{icon:download}}${style ? "Get the design system" : "Get the kit, free"}</a>
        <a class="btn light lg" href="/get-started" data-store-link>Lift your own site {{icon:chevron-right}}</a>
      </div>
    </div>
    <div class="kit-player">
      <div class="kp-bar"><i></i><i></i><i></i><span>${esc(hostOf(c.url) || k.slug)}</span><em>${video ? "Made with StyleLift" : "Captured with StyleLift"}</em></div>
      ${video ? `<video src="${video}" ${poster ? `poster="${poster}"` : ""} autoplay muted loop playsinline preload="metadata" aria-label="${esc(k.title)}, scrolled from top to bottom"></video>` : poster ? `<img src="${poster}" alt="${esc(k.title)}" width="1280" height="800">` : ""}
    </div>
  </div>
</section>

<section class="section tight" id="downloads">
  <div class="wrap kit-split">
    <div class="kit-files">
      <h2 class="h3">${style ? "The design system" : "What's in the kit"}</h2>
      <p class="kit-sub">${style ? "Measured from the live site by StyleLift. The site's code and pictures stay theirs: this is its design language, for reference and for your AI tools." : `${files.length} files, every one made by StyleLift from the page. Download what you need.`}</p>
      <div class="kit-need" id="kit-need" hidden role="status"></div>
      <ul class="kd-list">${fileRows}</ul>
    </div>
    <aside class="kit-made" aria-labelledby="made-title">
      <div class="km-head"><img src="/assets/mark.png" alt="" width="34" height="34"><div><small>Extracted and made by</small><b id="made-title">StyleLift</b></div></div>
      <ol class="km-steps">${madeList}</ol>
      ${total ? `<div class="km-total"><span>From a web address to ${style ? "a design system" : "a full kit"}</span><b>${esc(seconds(total))}</b></div>` : ""}
      <p class="km-note">${esc(k.made?.note || "No line of it was written by hand: StyleLift read the page and wrote every file.")}</p>
      <a class="btn primary km-cta" href="/get-started" data-store-link>{{icon:googlechrome}}Do this to your own site</a>
      <a class="km-try" href="/#try">or try it on the web first {{icon:chevron-right}}</a>
    </aside>
  </div>
</section>

${colors.length || fonts.length || designTabs.length ? `<section class="section tight kit-design">
  <div class="wrap">
    <div class="kit-sec-head"><h2 class="h3">The design system</h2><p class="kit-sub">Ready for Cursor, Claude Code, Codex, v0 or Lovable: drop DESIGN.md in your project and ask for a page in this style.</p></div>
    ${colors.length ? `<div class="kds-colors">${colors.map((x) => `<button type="button" class="kds-sw" data-copy-text="${esc(x.value)}" title="Copy ${esc(x.value)}"><i style="background:${esc(x.value)}"></i><b>${esc(x.value)}</b><small>${esc(x.name)}</small></button>`).join("")}</div>` : ""}
    ${fonts.length ? `<div class="kds-fonts">${fonts.map((f) => `<div class="kds-font"><span>Aa</span><b>${esc(f)}</b></div>`).join("")}</div>` : ""}
    ${designTabs.length ? `<div class="kds-code">
      <div class="kds-tabs" role="tablist">${designTabs.map(([kind, label], i) => `<button type="button" role="tab" aria-selected="${i === 0}" data-tab="${kind}">${esc(label)}</button>`).join("")}<button type="button" class="kds-copy" data-copy-tab>{{icon:copy}}<span>Copy</span></button></div>
      ${designTabs.map(([kind], i) => `<pre class="kds-pane" data-pane="${kind}"${i ? " hidden" : ""}><code>${esc(texts[kind].slice(0, 60000))}</code></pre>`).join("")}
    </div>` : ""}
  </div>
</section>` : ""}

${texts.prompt || texts.guide ? `<section class="section tight kit-words">
  <div class="wrap kit-split even">
    ${texts.prompt ? `<div class="kw-card"><div class="kw-head"><h2 class="h3">{{icon:wand-sparkles}}Animation prompt</h2><button type="button" class="btn sm light" data-copy-next>{{icon:copy}}<span>Copy</span></button></div><pre class="kw-prompt">${esc(texts.prompt)}</pre></div>` : ""}
    ${texts.guide ? `<div class="kw-card kw-guide"><h2 class="h3">{{icon:book-open}}How to use it</h2>${md(texts.guide)}</div>` : ""}
  </div>
</section>` : ""}

<section class="section tight kit-credit">
  <div class="wrap">
    <div class="kc-box">
      ${mark(k, "kc-mark")}
      <div>
        <h2 class="h3">Credit${style ? "" : " and license"}</h2>
        <p>${style ? `The design of <b>${esc(c.name || hostOf(c.url))}</b> belongs to its owners. StyleLift measured its colours, type and spacing from the live site; it shares no code, text, logos or pictures of theirs. StyleLift isn't affiliated with or endorsed by ${esc(c.name || hostOf(c.url))}.` : `<b>${esc(c.name || k.title)}</b> was designed by <b>${esc(c.by || "its authors")}</b>${c.license ? ` and shared under the ${c.licenseUrl ? `<a href="${esc(c.licenseUrl)}" rel="nofollow noopener" target="_blank">${esc(c.license)} license</a>` : `${esc(c.license)} license`}, which lets anyone use and change it with credit` : ""}. StyleLift lifted it into these formats; keep the credit when you use it.`}</p>
        ${c.note ? `<p class="kc-note">${esc(c.note)}</p>` : ""}
        <div class="kc-links">${c.url ? `<a href="${esc(c.url)}" rel="nofollow noopener" target="_blank">{{icon:globe}}${style ? "Visit the site" : "See the original"}</a>` : ""}${c.source ? `<a href="${esc(c.source)}" rel="nofollow noopener" target="_blank">{{icon:github}}Source</a>` : ""}${style ? `<a href="mailto:{{email}}?subject=${encodeURIComponent(`Remove /kits/${k.slug}`)}" rel="nofollow">{{icon:mail}}Own this site? Ask us to remove this page</a>` : ""}</div>
      </div>
    </div>
  </div>
</section>

${more.length ? `<section class="section tight kits-more"><div class="wrap"><div class="kit-sec-head row"><h2 class="h3">More kits</h2><a class="btn sm light" href="/kits">See them all {{icon:chevron-right}}</a></div><div class="kits-grid three">${more.map(card).join("\n")}</div></div></section>` : ""}
${closing("Your site, as a kit like this one", "StyleLift lifts any page you own into HTML, React, Next.js, WordPress, Figma and DESIGN.md. Free to start.")}`;
    const graph = [{
      "@type": "CreativeWork", name: k.title, description: k.tagline || "", url: `${render.site}/kits/${k.slug}`, image: poster ? render.site + poster : undefined,
      ...(c.license && !style ? { license: c.licenseUrl || c.license } : {}), ...(c.by ? { creator: { "@type": "Person", name: c.by } } : {}),
      ...(c.url ? { isBasedOn: c.url } : {}), publisher: { "@id": `${render.site}/#organization` },
    }];
    return render.page(`kits/${k.slug}`, { title: `${k.title}: ${style ? "design system" : "free kit (code, Figma, WordPress)"} | StyleLift`, description: `${k.tagline || k.title}. ${style ? "Its design system as DESIGN.md, tokens, Tailwind and CSS, measured by StyleLift." : "Free as HTML, React, Next.js, Elementor for WordPress, Figma layers and DESIGN.md, made with StyleLift."} Credit: ${byLine(k)}.`.slice(0, 300), page: "kits", image: poster || undefined, crumb: k.title, parent: { name: "Kits", route: "kits" }, graph, modified_time: k.updatedAt || k.made?.at }, body);
  }

  /** The homepage's section: the first three kits and a way to the gallery (nothing when there are none). */
  const teaser = () => {
    const kits = visible().slice(0, 3);
    if (!kits.length) return "";
    return `<link rel="stylesheet" href="/assets/kits.css">
<script src="/assets/kits.js" defer></script>
<section class="section" id="kits">
  <div class="wrap">
    <div class="sec-head center" data-reveal>
      <span class="chip">{{icon:package}}Free kits</span>
      <h2 class="h2">See what StyleLift makes, then keep it</h2>
      <p class="lead">Beautiful landing pages lifted with StyleLift into code, WordPress, Figma and a DESIGN.md for your AI tools. Download any of them free, credited to their designers.</p>
    </div>
    <div class="kits-grid three" data-reveal>
${kits.map(card).join("\n")}
    </div>
    <div class="center" style="margin-top:30px" data-reveal><a class="btn dark" href="/kits">Browse every kit {{icon:chevron-right}}</a></div>
  </div>
</section>`;
  };

  /** For the sitemap and llms.txt: the gallery and each kit shown in it. */
  const pages = () => [
    { route: "kits", meta: { title: "Free website kits made with StyleLift", description: "Landing pages as HTML, React, Next.js, Elementor for WordPress and Figma, plus design systems measured on real sites as DESIGN.md files." } },
    ...visible().map((k) => ({ route: `kits/${k.slug}`, meta: { title: k.title, description: `${k.tagline || ""} ${k.kind === "style" ? "(design system)" : "(free kit)"}`.trim(), modified_time: k.updatedAt || k.made?.at } })),
  ];

  /** A gallery page as HTML ("kits" or "kits/<slug>"), for the static export; null when there's no such page. */
  async function htmlFor(route) {
    if (route === "kits") return listPage();
    const k = visible().find((x) => `kits/${x.slug}` === route);
    return k ? kitPage(k) : null;
  }

  return { handle, pages, teaser, htmlFor, all, visible, on: isOn, wake, tick };
}
