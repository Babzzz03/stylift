// The kits gallery (web/kits.mjs), on a server of its own (sign-in emails go to a test outbox, never sent): the gallery
// and each kit's page with its credit, structured data, sitemap and llms.txt entries; free files download as they are,
// sign-in and Pro files only through a short-lived signed link; previews stream in ranges and can't run as pages; the
// admin adds, uploads, links, publishes, edits, hides, restores and deletes, and a design system entry never holds code.
//   node web/verify-kits.mjs
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const ok = (c, m) => { if (!c) failed++; console.log(`  ${c ? "✓" : "✗"} ${m}`); };

const dir = mkdtempSync(join(tmpdir(), "sl-kits-"));
const outbox = join(dir, "outbox.jsonl");
const ADMIN = "admin-key-for-kit-tests-0123456789abcd";
const port = 8700 + Math.floor(Math.random() * 90);
const server = spawn(process.execPath, [join(here, "server.mjs"), "--port", String(port)], {
  stdio: "ignore",
  env: { ...process.env, MONGODB_URI: "", PAYSTACK_TEST_SECRET_KEY: "", STRIPE_TEST_SECRET_KEY: "", RESEND_API_KEY: "", RENDER: "", GOOGLE_CLIENT_ID: "",
    STYLELIFT_DATA_DIR: dir, STYLELIFT_AUTH_OUTBOX: outbox, STYLELIFT_ADMIN_KEY: ADMIN, STYLELIFT_SITE_URL: "https://stylelift.org", STYLELIFT_KIT_MAX_MB: "1" },
});
const base = `http://127.0.0.1:${port}`;
const done = (c) => { server.kill(); rmSync(dir, { recursive: true, force: true }); process.exit(c); };
setTimeout(() => { console.log("timeout"); done(2); }, 90000);
for (let i = 0; i < 80; i++) { try { await fetch(base + "/healthz"); break; } catch { await sleep(150); } }

const call = async (path, { method = "GET", body, key, raw, headers = {}, redirect = "manual" } = {}) => {
  const r = await fetch(base + path, { method, redirect, headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(key ? { authorization: `Bearer ${key}` } : {}), ...headers }, body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined) });
  const buf = Buffer.from(await r.arrayBuffer());
  let json = null;
  try { json = JSON.parse(buf.toString("utf8")); } catch {}
  return { status: r.status, headers: r.headers, buf, text: buf.toString("utf8"), json };
};
const admin = (path, body) => call(path, { method: body === undefined ? "GET" : "POST", body, key: ADMIN });
const put = (slug, q, bytes) => call(`/api/admin/kits/${slug}/files?${new URLSearchParams(q)}`, { method: "PUT", key: ADMIN, raw: bytes, headers: { "content-type": "application/octet-stream" } });
const signIn = async (email) => {
  await call("/api/auth/start", { method: "POST", body: { email } });
  const code = existsSync(outbox) ? readFileSync(outbox, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((m) => m.to === email).at(-1)?.code : "";
  return (await call("/api/auth/verify", { method: "POST", body: { email, code } })).json;
};
const kitsRoot = join(here, "kits");
const builtins = existsSync(kitsRoot) ? readdirSync(kitsRoot).filter((d) => existsSync(join(kitsRoot, d, "kit.json"))) : [];

console.log("The gallery and the built-in kits");
ok(builtins.length >= 3, `kits ship with the site: ${builtins.join(", ")}`);
let r = await call("/kits");
ok(r.status === 200 && builtins.every((s) => r.text.includes(`href="/kits/${s}"`)), "/kits shows every built-in kit");
ok(/<title>Free website kits/.test(r.text) && r.text.includes('"CollectionPage"') && r.text.includes("Make a kit from your own site"), "the gallery: its title, structured data and the card for the extension");
ok(r.headers.get("content-security-policy")?.includes("script-src 'self'"), "the gallery has the site's own content security policy");
const first = builtins.includes("positivus") ? "positivus" : builtins[0];
const kit = JSON.parse(readFileSync(join(kitsRoot, first, "kit.json"), "utf8"));
r = await call(`/kits/${first}`);
ok(r.status === 200 && r.text.includes(kit.title) && r.text.includes("Extracted and made by") && r.text.includes(kit.credit.by.replace(/&/g, "&amp;")), `/kits/${first}: its name, the StyleLift section and the credit (${kit.credit.by})`);
const ld = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(r.text)?.[1].replace(/\\u003c/g, "<") || "{}");
const work = ld["@graph"]?.find((n) => n["@type"] === "CreativeWork");
const crumbs = ld["@graph"]?.find((n) => n["@type"] === "BreadcrumbList")?.itemListElement.map((c) => c.name);
ok(work?.license === kit.credit.licenseUrl && work?.isBasedOn === kit.credit.url && work?.creator?.name === kit.credit.by, "its structured data: a CreativeWork with the license, the original and its creator");
ok(JSON.stringify(crumbs) === JSON.stringify(["Home", "Kits", kit.title]), `its breadcrumb: ${crumbs?.join(" > ")}`);
ok(kit.files.filter((f) => !["video", "poster", "logo"].includes(f.kind)).every((f) => r.text.includes(`/kits/${first}/files/${encodeURIComponent(f.name)}`)), "every file of the kit has a download on its page");
r = await call("/sitemap.xml");
ok(r.text.includes("https://stylelift.org/kits</loc>") && builtins.every((s) => r.text.includes(`https://stylelift.org/kits/${s}</loc>`)), "the sitemap lists the gallery and each kit");
r = await call("/llms.txt");
ok(/## Kits/.test(r.text) && r.text.includes(`/kits/${first})`), "llms.txt has a Kits section");
r = await call("/");
ok(r.text.includes('id="kits"') && r.text.includes(`href="/kits/${first}"`), "the homepage shows the kits");

console.log("Downloads");
const free = kit.files.find((f) => f.access === "free" && f.kind === "html") || kit.files.find((f) => f.access === "free" && !["video", "poster", "logo"].includes(f.kind));
r = await call(`/kits/${first}/files/${encodeURIComponent(free.name)}`);
ok(r.status === 200 && r.buf.length === statSync(join(kitsRoot, first, free.name)).size && /attachment/.test(r.headers.get("content-disposition") || ""), `a free file downloads as it is (${free.name}, ${r.buf.length} bytes)`);
const gated = kit.files.find((f) => f.access === "signin");
r = await call(`/kits/${first}/files/${encodeURIComponent(gated.name)}`);
ok(r.status === 303 && r.headers.get("location") === `/kits/${first}?need=signin#downloads`, "a sign-in file without a link goes back to the kit page, asking to sign in");
r = await call(`/api/kits/${first}/files/${encodeURIComponent(gated.name)}/link`, { method: "POST" });
ok(r.status === 401 && r.json?.code === "signin", "asking for its link without an account: sign in first");
const visitor = await signIn(`kit-visitor-${Date.now()}@example.com`);
r = await call(`/api/kits/${first}/files/${encodeURIComponent(gated.name)}/link`, { method: "POST", key: visitor?.token });
const link = r.json?.url || "";
ok(r.status === 200 && /\?exp=\d+&sig=[\w-]+$/.test(link), "signed in: a short-lived signed link");
r = await call(link);
ok(r.status === 200 && r.buf.length === statSync(join(kitsRoot, first, gated.name)).size, `the signed link downloads it (${gated.name})`);
r = await call(link.replace(/sig=[\w-]+/, "sig=" + "A".repeat(43)));
ok(r.status === 303, "a link with a wrong signature doesn't");
r = await call(link.replace(/exp=\d+/, "exp=" + (Date.now() + 9e8)));
ok(r.status === 303, "a link with a later expiry than it was signed for doesn't");
const other = kit.files.find((f) => f.access === "signin" && f.name !== gated.name);
if (other) { r = await call(link.replace(encodeURIComponent(gated.name), encodeURIComponent(other.name))); ok(r.status === 303, "a link signed for one file doesn't open another"); }

console.log("Previews");
const video = kit.files.find((f) => f.kind === "video");
r = await call(`/kits/${first}/media/${video.name}`, { headers: { range: "bytes=0-99" } });
ok(r.status === 206 && r.buf.length === 100 && r.headers.get("content-range") === `bytes 0-99/${video.size}` && r.headers.get("content-type") === "video/mp4", "the video streams in ranges");
ok(/sandbox/.test(r.headers.get("content-security-policy") || "") && r.headers.get("x-content-type-options") === "nosniff", "a kit's file never runs as a page of the site (sandboxed, no sniffing)");
r = await call(`/kits/${first}/media/${encodeURIComponent(free.name)}`);
ok(r.status === 404, "a download isn't served as a preview");
r = await call("/kits/no-such-kit");
ok(r.status === 404 && r.text.includes("<html"), "an unknown kit is the site's 404 page");

console.log("The admin's side");
r = await call("/api/admin/kits", { key: "not-the-admin-key-0000000000000000000" });
ok(r.status === 401, "without the admin key the kits are refused");
r = await admin("/api/admin/kits");
ok(r.status === 200 && builtins.every((s) => r.json.kits.some((k) => k.slug === s && k.builtin)) && r.json.storage?.backend === "disk", "the admin sees every kit and where uploads are kept");
r = await admin("/api/admin/kits", { slug: "Not A Slug", title: "x" });
ok(r.status === 400, "an address with spaces or capitals is refused");
r = await admin("/api/admin/kits", { slug: first, title: "x" });
ok(r.status === 409, "an address already taken is refused");
r = await admin("/api/admin/kits", { slug: "acme-saas", title: "Acme <script>alert(1)</script> {{icon:x}}", tagline: "A landing page", kind: "kit", published: false, credit: { name: "Acme", by: "Ada", url: "https://acme.example", license: "MIT", licenseUrl: "javascript:alert(1)" } });
ok(r.status === 201 && r.json.kits.some((k) => k.slug === "acme-saas" && k.credit.licenseUrl === ""), "a new kit (a script address in its credit is dropped)");
r = await call("/kits/acme-saas");
ok(r.status === 404, "not shown until it's published");
const zip = Buffer.alloc(4096, 7);
r = await put("acme-saas", { kind: "html", access: "pro", name: "acme-html.zip", label: "HTML project" }, zip);
const acmeFile = r.json?.kits.find((k) => k.slug === "acme-saas")?.files.find((f) => f.kind === "html");
ok(r.status === 201 && acmeFile?.size === 4096 && acmeFile.access === "pro" && !acmeFile.path, "a file uploaded to it (Pro only)");
r = await put("acme-saas", { kind: "video", name: "preview.mp4" }, Buffer.alloc(2048, 1));
r = await put("acme-saas", { kind: "video", name: "preview2.mp4" }, Buffer.alloc(1024, 2));
ok(r.json?.kits.find((k) => k.slug === "acme-saas").files.filter((f) => f.kind === "video").length === 1, "a new video replaces the old one");
r = await put("acme-saas", { kind: "html", name: "big.zip" }, Buffer.alloc(1_200_000, 3));
ok(r.status === 413, "a file over the size limit is refused");
r = await admin("/api/admin/kits/acme-saas/files", { kind: "figma", label: "Figma", url: "https://drive.example.com/acme-figma.zip", access: "signin", size: 5e6 });
ok(r.status === 201, "a file linked from elsewhere");
r = await admin("/api/admin/kits/acme-saas/files", { kind: "figma", url: "http://drive.example.com/x.zip" });
ok(r.status === 400, "a link must be https");
r = await admin("/api/admin/kits/acme-saas", { published: true, order: 0 });
r = await call("/kits/acme-saas");
ok(r.status === 200 && !r.text.includes("<script>alert(1)") && r.text.includes("Acme &lt;script&gt;") && !r.text.includes('class="i i-x'), "published: its page shows what was typed as text, never as markup or icons");
r = await call("/kits");
ok(r.text.indexOf('href="/kits/acme-saas"') < r.text.indexOf(`href="/kits/${first}"`), "order 0 comes first in the gallery");
const pro = await signIn(`kit-pro-${Date.now()}@example.com`);
r = await call(`/api/kits/acme-saas/files/${acmeFile.id}/link`, { method: "POST", key: pro?.token });
ok(r.status === 402 && r.json?.code === "pro", "a Pro file for a free account: Pro first");
r = await admin("/api/admin/plan", { account: pro.account.id, plan: "pro" });
ok(r.status === 200 && r.json.plan === "pro", "the admin moves that account to Pro");
r = await call(`/api/kits/acme-saas/files/${acmeFile.id}/link`, { method: "POST", key: pro?.token });
const proLink = r.json?.url;
r = await call(proLink);
ok(r.status === 200 && r.buf.equals(zip), "on Pro: the uploaded file downloads byte for byte");
const linked = (await admin("/api/admin/kits")).json.kits.find((k) => k.slug === "acme-saas").files.find((f) => f.source === "link");
r = await call(`/api/kits/acme-saas/files/${linked.id}/link`, { method: "POST", key: visitor?.token });
r = await call(r.json?.url || "/x");
ok(r.status === 302 && r.headers.get("location") === "https://drive.example.com/acme-figma.zip", "a linked file sends a signed-in visitor on to where it's kept");
r = await admin(`/api/admin/kits/acme-saas/files/${acmeFile.id}`, { access: "free" });
r = await call(`/kits/acme-saas/files/${acmeFile.id}`);
ok(r.status === 200 && r.buf.equals(zip), "made free from the dashboard: a plain download");
console.log("Counting people, not bots");
const UA = (v) => `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${v}.0.0.0 Safari/537.36`;
const person = (v) => ({ "user-agent": UA(v), "accept-language": "en-GB,en;q=0.9" });
const counts = async () => { const k = (await admin("/api/admin/kits")).json.kits.find((x) => x.slug === "acme-saas"); return { views: k.stats?.views || 0, files: k.stats?.downloads?.[acmeFile.id] || 0 }; };
let was = await counts();
await call("/kits/acme-saas", { headers: person(131) });
await call("/kits/acme-saas", { headers: person(131) }); // (the same person again today)
await call("/kits/acme-saas", { headers: person(132) }); // (someone else)
for (const headers of [
  { "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", "accept-language": "en" },
  { "user-agent": "Mozilla/5.0 (Linux; Android 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Mobile Safari/537.36 (compatible; Bytespider; spider-feedback@bytedance.com)", "accept-language": "en" },
  { "user-agent": "facebookexternalhit/1.1", "accept-language": "en" },
  { "user-agent": "WhatsApp/2.24.1 A" },
  { "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/120.0.0.0 Safari/537.36", "accept-language": "en" },
  { "user-agent": UA(133) }, // (no language: a tool)
  { ...person(134), "sec-purpose": "prefetch;prerender" },
  { ...person(135), cookie: "theme=dark; sl_staff=1" }, // (the admin's browser)
  {}, // (a script)
]) await call("/kits/acme-saas", { headers });
await call("/kits/acme-saas", { method: "HEAD", headers: person(136) });
let after = await counts();
ok(after.views - was.views === 2, `page views: 2 people counted once each; bots, link previews, a prefetch, the admin and HEAD requests not (${after.views - was.views})`);
was = after;
await call(`/kits/acme-saas/files/${acmeFile.id}`, { headers: person(131) });
await call(`/kits/acme-saas/files/${acmeFile.id}`, { headers: person(131) });
await call(`/kits/acme-saas/files/${acmeFile.id}`, { headers: { ...person(137), range: "bytes=0-" } });
await call(`/kits/acme-saas/files/${acmeFile.id}`, { headers: { ...person(138), range: "bytes=500-" } }); // (the rest of a download in pieces)
await call(`/kits/acme-saas/files/${acmeFile.id}`, { headers: { "user-agent": "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)", "accept-language": "en" } });
await call(`/kits/acme-saas/files/${acmeFile.id}`, { headers: { ...person(139), cookie: "sl_staff=1" } });
after = await counts();
ok(after.files - was.files === 2, `downloads: 2 people counted once each; a later piece of a download, a bot and the admin not (${after.files - was.files})`);

console.log("Starting the counts again");
r = await call("/api/admin/kits/stats", { method: "POST", body: { action: "reset" } });
ok(r.status === 401, "only the admin can set the counts back to zero");
r = await admin("/api/admin/kits/stats", { action: "reset" });
ok(r.status === 200 && r.json.kits.every((k) => !k.stats?.views && !Object.values(k.stats?.downloads || {}).some(Boolean)), "every kit's views and downloads are back to zero");
ok(Math.abs(Date.parse(r.json.statsSince) - Date.now()) < 60000 && (await admin("/api/admin/kits")).json.statsSince === r.json.statsSince, "the dashboard is told when counting started again");
await call("/kits/acme-saas", { headers: person(131) }); // (already counted today, before the reset)
await call("/kits/acme-saas", { headers: person(131) });
after = await counts();
ok(after.views === 1, `after the reset someone seen earlier today counts again, once (${after.views})`);
r = await admin("/api/admin/kits", { slug: "stats", title: "Stats" });
ok(r.status === 409, "a kit can't take the address the counts use");
{
  // (on Render the record is in MongoDB: what was saved must all come back when the server starts again)
  const { openKitStore } = await import("./kits.mjs");
  let saved = null;
  const record = { _id: "main", kits: [{ slug: "a" }], stats: { a: { views: 3, downloads: {} } }, statsSince: "2026-12-28T00:00:00.000Z", publish: { on: true, perDay: 7 }, queue: [{ id: "q1" }], bulk: { run: false, made: 2 } };
  const col = { findOne: async () => structuredClone(record), replaceOne: async (q, doc) => { saved = doc; } };
  const kept = await openKitStore({ client: { db: () => ({ collection: () => col }) } });
  ok(kept.data.publish?.on === true && kept.data.publish.perDay === 7 && kept.data.queue?.length === 1 && kept.data.bulk?.made === 2 && kept.data.statsSince === record.statsSince, "MongoDB: the publishing schedule, the queue and the counting date survive a restart");
  await kept.save();
  ok(JSON.stringify(saved) === JSON.stringify(record), "MongoDB: saving writes the same record back");
  const fresh = await openKitStore({ client: { db: () => ({ collection: () => ({ ...col, findOne: async () => null }) }) } });
  ok(Array.isArray(fresh.data.kits) && fresh.data.kits.length === 0 && typeof fresh.data.stats === "object", "MongoDB: an empty database starts with no kits");
}

console.log("Design systems hold no code");
r = await admin("/api/admin/kits", { slug: "some-site", title: "Some Site", kind: "style", published: true, credit: { name: "Some Site", url: "https://some.example" } });
ok(r.status === 201, "a design system entry");
r = await put("some-site", { kind: "react", name: "react.zip" }, Buffer.alloc(100));
ok(r.status === 400, "uploading code to it is refused");
r = await admin("/api/admin/kits/some-site/files", { kind: "html", url: "https://drive.example.com/site.zip" });
ok(r.status === 400, "linking code to it is refused");
r = await put("some-site", { kind: "design-md", name: "DESIGN.md" }, Buffer.from("# Some Site\n\n- **Primary:** `#123456`\n"));
ok(r.status === 201, "its DESIGN.md is accepted");
r = await call("/kits/some-site");
ok(r.status === 200 && r.text.includes("Design system of") && r.text.includes("shares no code"), "its page says it's a design system and shares no code");
await admin("/api/admin/kits/acme-saas", { kind: "style" });
r = await admin("/api/admin/kits");
ok(!r.json.kits.find((k) => k.slug === "acme-saas").files.some((f) => ["html", "figma"].includes(f.kind)), "turning a full kit into a design system drops its code files");
r = await admin("/api/admin/kits/some-site/extract", { url: "http://127.0.0.1:9/" });
ok([400, 503].includes(r.status), `Extract refuses a private address (or is off without the hosted browser): ${r.json?.error}`);

console.log("Built-in kits from the dashboard");
r = await admin(`/api/admin/kits/${first}`, { title: "Renamed Kit" });
r = await call(`/kits/${first}`);
ok(r.text.includes("Renamed Kit") && r.status === 200, "editing a built-in kit changes its page");
const copy = (await admin("/api/admin/kits")).json.kits.find((k) => k.slug === first);
ok(copy.edited && copy.files.length === kit.files.length && !copy.files.some((f) => f.path), "the admin's copy keeps every file (found beside kit.json, no stored paths)");
r = await call(`/kits/${first}/files/${encodeURIComponent(free.name)}`);
ok(r.status === 200, "its files still download");
await admin(`/api/admin/kits/${first}`, { action: "restore" });
r = await call(`/kits/${first}`);
ok(r.text.includes(kit.title) && !r.text.includes("Renamed Kit"), "Restore goes back to the built-in version");
await admin(`/api/admin/kits/${first}`, { action: "delete" });
r = await call(`/kits/${first}`);
const gallery = await call("/kits");
ok(r.status === 404 && !gallery.text.includes(`href="/kits/${first}"`), "a built-in kit can be hidden");
await admin(`/api/admin/kits/${first}`, { action: "restore" });
r = await call(`/kits/${first}`);
ok(r.status === 200, "and brought back");

console.log("Deleting");
const before = (await admin("/api/admin/kits")).json.storage.files;
r = await admin("/api/admin/kits/acme-saas", { action: "delete" });
ok(r.status === 200 && !r.json.kits.some((k) => k.slug === "acme-saas") && r.json.storage.files < before, `deleting a kit deletes its uploads (${before} → ${r.json.storage.files} files)`);
r = await call(proLink);
ok(r.status === 404 || r.status === 303, "its old links stop working");

console.log(failed ? `\n${failed} check(s) failed` : "\nAll passed");
done(failed ? 1 : 0);
