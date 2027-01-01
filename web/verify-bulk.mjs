// Adding many sites to the kits gallery (web/kits.mjs, web/bulk-local.mjs, web/robots.mjs).
// Part one runs the queue itself with stand-ins for the browser and the AI: pasting addresses (doubles and bad lines
// left out), the server's worker, robots.txt, failures and retries, the storage stop, a computer claiming addresses
// (and one that stops answering), a restart in the middle, and showing, hiding and deleting many at once.
// Part two is the real thing on this computer: a test server, a test page, and `npm run bulk` with headless Chrome.
//   node web/verify-bulk.mjs
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { createKits, openKitStore } from "./kits.mjs";
import { allowedBy, rulesFor } from "./robots.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const ok = (c, m) => { if (!c) failed++; console.log(`  ${c ? "✓" : "✗"} ${m}`); };
const dirs = [];
const temp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); dirs.push(d); return d; };
const kill = [];
const finish = (code) => { for (const k of kill) try { k(); } catch {} for (const d of dirs) rmSync(d, { recursive: true, force: true }); process.exit(code); };
setTimeout(() => { console.log("timeout"); finish(2); }, 240000).unref();

// ── part one: the queue, with stand-ins ────────────────────────────────────────────────────────────────────────────
console.log("robots.txt");
const rules = rulesFor("User-agent: *\nDisallow: /private\nAllow: /private/open\n\nUser-agent: StyleLift\nDisallow: /no-stylelift\n");
ok(allowedBy(rules, "/no-stylelift") === false && allowedBy(rules, "/private") === true, "a StyleLift group is used instead of * when there is one");
const star = rulesFor("User-agent: *\nDisallow: /private\nAllow: /private/open\nDisallow: /*.pdf$\n");
ok(!allowedBy(star, "/private/x") && allowedBy(star, "/private/open/y") && !allowedBy(star, "/a.pdf") && allowedBy(star, "/"), "the longest rule wins, Allow wins a tie, * and $ work");
ok(allowedBy(rulesFor("User-agent: *\nDisallow:\n"), "/anything"), "an empty Disallow allows everything");

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]).toString("base64");
let tint = "#5e6ad2";
const made = (url) => {
  const host = new URL(url).hostname.replace(/^www\./, "");
  const name = host.split(".")[0].replace(/^./, (c) => c.toUpperCase());
  return { designMd: `# ${name}: Design System\n`, tokens: JSON.stringify({ color: {} }), tailwind: "@theme {}\n", css: ":root {}\n", shot: JPEG, logo: null, seconds: 4, name, tagline: `${name} measured`, accent: tint };
};
const calls = { extract: [], finish: [], robots: [] };
let clock = Date.now();
const store = await openKitStore({ dir: temp("sl-bulk-") });
const send = (res, status, body) => { res.status = status; res.body = body; res.headersSent = true; };
const options = {
  send, store, accounts: { isAdmin: () => true, find: () => null }, ledger: null, render: { page: (r, m, b) => b, headers: {}, site: "https://stylelift.org" },
  extract: async (url) => { calls.extract.push(url); await sleep(5); if (url.includes("broken")) throw new Error("Couldn't read that site: it never loaded"); return made(url); },
  finish: async (url, cap) => { calls.finish.push(url); if (!cap?.tokens?.colors) throw new Error("What came back isn't a design system."); return made(url); },
  robots: async (url) => { calls.robots.push(url); return url.includes("no-bots") ? { ok: false, reason: "Its robots.txt asks bots not to read this page." } : { ok: true }; },
  now: () => clock, pause: 0, resume: 10,
};
let kits = createKits(options);
const req = (method, path, body) => Object.assign(Readable.from([Buffer.from(body === undefined ? "" : JSON.stringify(body))]), { method, url: path, headers: { "content-type": "application/json" } });
const call = async (method, path, body) => { const res = { headersSent: false }; await kits.handle(req(method, path, body), res, path, "127.0.0.1"); return res; };
const view = async () => (await call("GET", "/api/admin/kits/bulk")).body;
const settle = async () => { for (let i = 0; i < 400; i++) { const v = await view(); if (!v.counts.running && (!v.run || !v.counts.queued)) return v; await sleep(10); } return view(); };
const kitList = async () => (await call("GET", "/api/admin/kits")).body.kits;

console.log("Pasting addresses");
let r = await call("POST", "/api/admin/kits/bulk", { text: "https://linear.app, SaaS\nvercel.com\nhttps://www.linear.app/\n# a comment\nnot an address\nhttps://linear.dev | Docs\nhttps://broken.example\nhttps://no-bots.example\nhttp://localhost:3000\n", category: "Startups" });
ok(r.status === 200 && r.body.added.added === 5 && r.body.added.already === 1 && r.body.added.bad.length === 2, `5 added, 1 double left out (www and a trailing slash are the same page), 2 refused (${r.body.added.bad.join(", ")})`);
let v = r.body;
ok(v.items.find((x) => x.url === "https://linear.app/").category === "SaaS" && v.items.find((x) => x.url === "https://vercel.com/").category === "Startups" && v.items.find((x) => x.url === "https://linear.dev/").category === "Docs", "a category per line, else the one for all of them");
ok(v.counts.queued === 5 && !v.run && calls.extract.length === 0, "nothing is read until a worker starts");
r = await call("POST", "/api/admin/kits/bulk", { text: "https://linear.app" });
ok(r.body.added.added === 0 && r.body.added.already === 1, "pasting the same address again adds nothing");
r = await call("POST", "/api/admin/kits/bulk", { text: Array.from({ length: 501 }, (_, i) => `https://s${i}.example`).join("\n") });
ok(r.status === 413, "up to 500 addresses at a time");
r = await call("POST", "/api/admin/kits", { slug: "bulk", title: "x" });
ok(r.status === 409, "an entry can't take the address the queue uses (/api/admin/kits/bulk)");

console.log("The server's worker");
r = await call("POST", "/api/admin/kits/bulk/run", { run: true });
ok(r.status === 200 && r.body.run, "the admin starts it");
v = await settle();
ok(v.counts.done === 3 && v.counts.failed === 1 && v.counts.skipped === 1, `every address handled: 3 added, 1 failed, 1 skipped (${JSON.stringify(v.counts)})`);
ok(!calls.extract.some((u) => u.includes("no-bots")), "a page robots.txt keeps out is never opened");
const failedJob = v.items.find((x) => x.status === "failed"), skippedJob = v.items.find((x) => x.status === "skipped");
ok(/never loaded/.test(failedJob.error) && /robots\.txt/.test(skippedJob.error), "each says why");
let list = await kitList();
const lin = list.find((k) => k.credit?.url === "https://linear.app/"), lin2 = list.find((k) => k.credit?.url === "https://linear.dev/");
ok(lin?.slug === "linear" && lin2?.slug === "linear-dev", `short addresses that don't collide: /kits/${lin?.slug}, /kits/${lin2?.slug}`);
ok(lin.kind === "style" && lin.published === false && lin.bulk && lin.title === "Linear" && lin.tagline === "Linear measured" && lin.accent === "#5e6ad2" && lin.category === "SaaS", "a hidden design system entry, named, with its one line, accent and category");
ok(["design-md", "tokens", "tailwind", "css", "poster"].every((k) => lin.files.some((f) => f.kind === k)) && lin.credit.name === "Linear", "with its files and its credit");
ok(v.perSite > 0 && v.storage.bytes > 0, `the storage it takes is counted (about ${v.perSite} bytes a site here)`);
r = await call("GET", "/kits/linear");
ok(r.status !== 200 || !r.body, "a hidden entry has no page yet");

console.log("Retrying, reading again, removing");
r = await call("POST", "/api/admin/kits/bulk/retry");
ok(r.body.counts.queued === 1 && r.body.counts.skipped === 1, "Retry puts the failed one back (a robots.txt skip stays skipped)");
v = await settle();
ok(v.counts.failed === 1 && v.items.find((x) => x.status === "failed").tries === 1, "it fails again, plainly");
const doneJob = v.items.find((x) => x.slug === "linear");
const before = list.filter((k) => k.slug.startsWith("linear")).length;
await call("POST", `/api/admin/kits/bulk/${doneJob.id}`, { action: "retry" });
v = await settle();
list = await kitList();
ok(list.filter((k) => k.slug.startsWith("linear")).length === before && v.items.find((x) => x.id === doneJob.id).status === "done", "reading an added site again refreshes its entry instead of making a second one");
// a better reading corrects the colour it wrote before, and never the admin's own words
await call("POST", "/api/admin/kits/linear", { tagline: "Our own words" });
tint = "#ff4bc1";
await call("POST", `/api/admin/kits/bulk/${doneJob.id}`, { action: "retry" });
await settle();
let again = (await kitList()).find((k) => k.slug === "linear");
ok(again.accent === "#ff4bc1" && again.tagline === "Our own words", `a second reading corrects its own colour and keeps the admin's line (${again.accent}, ${again.tagline})`);
await call("POST", "/api/admin/kits/linear", { accent: "#123456" });
tint = "#5e6ad2";
await call("POST", `/api/admin/kits/bulk/${doneJob.id}`, { action: "retry" });
await settle();
again = (await kitList()).find((k) => k.slug === "linear");
ok(again.accent === "#123456", "a colour the admin picked stays");
r = await call("POST", `/api/admin/kits/bulk/${failedJob.id}`, { action: "remove" });
ok(!r.body.items.some((x) => x.id === failedJob.id), "an address can be taken out of the queue");
await call("POST", "/api/admin/kits/bulk/run", { run: false });

console.log("A computer doing the work");
await call("POST", "/api/admin/kits/bulk", { text: "https://raycast.com\nhttps://ramp.com\nhttps://wise.com" });
r = await call("POST", "/api/admin/kits/bulk/claim", { name: "my-mac" });
const job = r.body.job;
ok(r.status === 200 && job?.url === "https://raycast.com/" && r.body.left === 2, "a computer claims the next address");
v = await view();
ok(v.items.find((x) => x.id === job.id).status === "running" && v.items.find((x) => x.id === job.id).by === "computer" && v.computer.name === "my-mac", "the dashboard shows it working, and which computer");
r = await call("POST", `/api/admin/kits/bulk/${job.id}/result`, { capture: { tokens: { colors: [], typography: {}, meta: {} }, shot: JPEG, icons: [], seconds: 12 } });
ok(r.body.status === "done" && r.body.slug === "raycast" && calls.finish.includes("https://raycast.com/"), "its measurements are finished on the server: /kits/raycast");
r = await call("POST", `/api/admin/kits/bulk/${job.id}/result`, { capture: { tokens: { colors: [] } } });
ok(r.status === 409, "a second answer for a finished address is refused");
const j2 = (await call("POST", "/api/admin/kits/bulk/claim", {})).body.job;
r = await call("POST", `/api/admin/kits/bulk/${j2.id}/result`, { capture: { tokens: {} } });
ok(r.body.status === "failed" && /isn't a design system/.test(r.body.error), "measurements that don't hold up fail the address");
const j3 = (await call("POST", "/api/admin/kits/bulk/claim", {})).body.job;
clock += 6 * 60000; // the computer went quiet
v = await view();
ok(v.items.find((x) => x.id === j3.id).status === "queued" && /stopped answering/.test(v.items.find((x) => x.id === j3.id).error), "an address held by a computer that stopped answering goes back in the queue");
r = await call("POST", "/api/admin/kits/bulk/claim", {});
ok(r.body.job?.id === j3.id, "and is handed out again");
await call("POST", `/api/admin/kits/bulk/${j3.id}/result`, { skipped: "Its robots.txt asks bots not to read this page." });
ok((await view()).items.find((x) => x.id === j3.id).status === "skipped", "the computer can skip one for robots.txt");
ok((await call("POST", "/api/admin/kits/bulk/claim", {})).body.job === null, "an empty queue hands out nothing");

console.log("A restart in the middle, and a full storage");
await call("POST", "/api/admin/kits/bulk", { text: "https://intercom.com\nhttps://brex.com" });
store.data.queue.find((q) => q.url === "https://intercom.com/").status = "running";
store.data.queue.find((q) => q.url === "https://intercom.com/").by = "server";
store.data.bulk.run = true;
kits = createKits(options); // the server starts again
v = await settle();
ok(v.items.find((x) => x.url === "https://intercom.com/").status === "done" && v.items.find((x) => x.url === "https://brex.com/").status === "done", "what it was reading goes back in the queue, and the worker carries on");
await call("POST", "/api/admin/kits/bulk/run", { run: false }); // one worker per store, as on the real server
await sleep(30);
kits = createKits({ ...options, storageLimit: 1 });
await call("POST", "/api/admin/kits/bulk", { text: "https://cursor.com\nhttps://superhuman.com" });
await call("POST", "/api/admin/kits/bulk/run", { run: true });
v = await settle();
ok(!v.run && /storage is nearly full/.test(v.note) && v.counts.queued === 2, "with the storage full the worker stops before reading, and says why");
r = await call("POST", "/api/admin/kits/bulk/claim", {});
ok(r.body.job === null && /storage/.test(r.body.stop), "and a computer is told to stop too");
kits = createKits(options);
await call("POST", "/api/admin/kits/bulk/clear", { which: "queued" });
v = await view();
ok(v.counts.queued === 0 && v.counts.done > 0, "the waiting ones can be cleared, the rest stay");
await call("POST", "/api/admin/kits/bulk/clear", { which: "done" });
ok((await view()).counts.done === 0 && (await kitList()).some((k) => k.slug === "linear"), "clearing the added ones keeps their entries");

console.log("Many at once");
list = await kitList();
const some = list.filter((k) => k.bulk).map((k) => k.slug);
r = await call("POST", "/api/admin/kits/many", { slugs: some, action: "show" });
ok(r.body.changed === some.length && r.body.kits.filter((k) => k.bulk).every((k) => k.published), `${some.length} shown at once`);
r = await call("GET", "/kits/linear");
ok(r.status === 200 && /isn't affiliated with or endorsed by/.test(r.body) && /Ask us to remove this page/.test(r.body) && r.body.includes("mailto:{{email}}?subject=Remove%20%2Fkits%2Flinear"), "its page says StyleLift isn't affiliated, with a way to ask for removal");
r = await call("POST", "/api/admin/kits/many", { slugs: some.slice(0, 2), action: "hide" });
ok(r.body.kits.filter((k) => some.slice(0, 2).includes(k.slug)).every((k) => k.published === false), "hidden at once");
const files = (await call("GET", "/api/admin/kits")).body.storage.files;
r = await call("POST", "/api/admin/kits/many", { slugs: some.slice(0, 2), action: "delete" });
ok(!r.body.kits.some((k) => some.slice(0, 2).includes(k.slug)) && r.body.storage.files < files, "deleted at once, with their files");
ok((await call("POST", "/api/admin/kits/many", { slugs: some, action: "explode" })).status === 400, "only show, hide or delete");
const locked = createKits({ ...options, accounts: { isAdmin: () => false, find: () => null } });
const res = { headersSent: false };
await locked.handle(req("POST", "/api/admin/kits/bulk/claim", {}), res, "/api/admin/kits/bulk/claim", "1.2.3.4");
ok(res.status === 401, "without the admin key nothing in the queue answers");

// ── part two: the real thing ───────────────────────────────────────────────────────────────────────────────────────
console.log("On this computer: a test server, a test page and npm run bulk");
const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Fixture Co | Tools for builders</title>
<style>body{margin:0;background:#0f1115;color:#f2f3f5;font:16px/1.6 Georgia,serif}main{max-width:960px;margin:0 auto;padding:96px 24px}h1{font-size:56px;line-height:1.05;letter-spacing:-1.1px;margin:0 0 16px}
p{color:#a3a8b3}.cta{display:inline-block;background:#d9480f;color:#fff;border-radius:999px;padding:12px 22px;text-decoration:none;font-weight:600;font-family:system-ui}.card{background:#171a21;border:1px solid #262a33;border-radius:12px;padding:24px;margin-top:24px}</style></head>
<body><main><h1>Build with Fixture</h1><p>Plain words for a test page, long enough to count as body text in the measurements.</p><a class="cta" href="#">Start building</a><a class="cta" href="#">Get started</a>
<div class="card"><h3>One card</h3><p>Card words.</p></div><div class="card"><h3>Two cards</h3><p>More card words.</p></div></main></body></html>`;
const fixture = createServer((q, s) => {
  if (q.url === "/robots.txt") { s.writeHead(200, { "content-type": "text/plain" }); return s.end("User-agent: *\nDisallow: /private\n"); }
  if (q.url === "/gone") return q.socket.destroy(); // (the connection drops: Chrome shows its own error page)
  s.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  s.end(page);
});
await new Promise((ready) => fixture.listen(0, "127.0.0.1", ready));
kill.push(() => fixture.close());
const fx = `http://127.0.0.1:${fixture.address().port}`;
const ADMIN = "admin-key-for-bulk-tests-0123456789abcdef";
const port = 8800 + Math.floor(Math.random() * 90);
const server = spawn(process.execPath, [join(here, "server.mjs"), "--port", String(port)], {
  stdio: "ignore",
  env: { ...process.env, MONGODB_URI: "", DEEPSEEK_API_KEY: "", PAYSTACK_TEST_SECRET_KEY: "", STRIPE_TEST_SECRET_KEY: "", RESEND_API_KEY: "", RENDER: "", GOOGLE_CLIENT_ID: "",
    STYLELIFT_DATA_DIR: temp("sl-bulk-server-"), STYLELIFT_ADMIN_KEY: ADMIN, STYLELIFT_SITE_URL: "https://stylelift.org", STYLELIFT_KITS_ALLOW_LOCAL: "1" },
});
kill.push(() => server.kill());
const base = `http://127.0.0.1:${port}`;
for (let i = 0; i < 200; i++) { try { await fetch(base + "/healthz"); break; } catch { await sleep(150); } }
const api = async (path, body, key = ADMIN) => { const q = await fetch(base + path, { method: body === undefined ? "GET" : "POST", headers: { "content-type": "application/json", authorization: `Bearer ${key}` }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: q.status, json: await q.json().catch(() => null) }; };
ok((await api("/api/admin/kits/bulk/claim", {}, "wrong-key-0123456789abcdefghij")).status === 401, "the real server refuses a wrong admin key");
r = await api("/api/admin/kits/bulk", { text: `${fx}/, Testing\n${fx}/private\n${fx}/gone` });
ok(r.status === 200 && r.json.added.added === 3, "three test addresses queued on the real server");
const runner = spawn(process.execPath, [join(here, "bulk-local.mjs"), "--site", base, "--max", "3"], { env: { ...process.env, STYLELIFT_ADMIN_KEY: ADMIN, STYLELIFT_SITE_URL: "" }, stdio: ["ignore", "pipe", "pipe"] });
kill.push(() => runner.kill("SIGKILL"));
let out = "";
runner.stdout.on("data", (c) => (out += c));
runner.stderr.on("data", (c) => (out += c));
const code = await new Promise((resolve) => runner.on("exit", resolve));
if (/Chrome wasn't found/.test(out)) {
  console.log("  (no Chrome on this computer: the real run is left out)");
} else {
  ok(code === 0 && /added as \/kits\//.test(out) && /skipped: Its robots\.txt/.test(out), `npm run bulk read the page with Chrome and skipped the one robots.txt keeps out (${out.trim().split("\n").filter((l) => /added|skipped|failed/.test(l)).join(" · ")})`);
  const all = (await api("/api/admin/kits")).json.kits;
  ok(/\/gone … failed: The page couldn't be opened/.test(out) && all.filter((k) => k.bulk).length === 1, "a page that can't be opened fails, and Chrome's own error page never becomes an entry");
  const fixtureKit = all.find((k) => k.credit?.url === `${fx}/`);
  ok(fixtureKit && fixtureKit.kind === "style" && fixtureKit.published === false && fixtureKit.title === "Fixture Co" && fixtureKit.category === "Testing", `a hidden entry named from the page: ${fixtureKit?.title} (/kits/${fixtureKit?.slug})`);
  ok(fixtureKit && ["design-md", "tokens", "tailwind", "css", "poster"].every((k) => fixtureKit.files.some((f) => f.kind === k)), "with DESIGN.md, tokens, Tailwind, CSS variables and the picture");
  ok(fixtureKit?.accent === "#d9480f", `the card's accent is the page's button colour (${fixtureKit?.accent})`);
  ok(fixtureKit?.slug === "fixture-co", `named from the page, not its address (/kits/${fixtureKit?.slug})`);
  const hidden = await fetch(`${base}/kits/${fixtureKit.slug}/files/${encodeURIComponent(fixtureKit.files.find((f) => f.kind === "design-md").id)}`);
  ok(hidden.status === 404, "while it's hidden, its files aren't served");
  const look = (key) => fetch(`${base}/kits/${fixtureKit.slug}/files/${encodeURIComponent(fixtureKit.files.find((f) => f.kind === "design-md").id)}`, { headers: { authorization: `Bearer ${key}` } });
  ok((await look(ADMIN)).status === 200 && (await look("wrong-key-0123456789abcdefghij")).status === 404, "the admin's key opens them, to check before showing; a wrong key doesn't");
  await api("/api/admin/kits/many", { slugs: [fixtureKit.slug], action: "show" });
  const shown = await (await fetch(`${base}/kits/${fixtureKit.slug}`)).text();
  const dl = await (await fetch(`${base}/kits/${fixtureKit.slug}/files/${encodeURIComponent(fixtureKit.files.find((f) => f.kind === "design-md").id)}`)).text();
  ok(/# Fixture Co: Design System/.test(dl) && /#d9480f/.test(dl) && /Georgia/.test(dl), "shown: its DESIGN.md has the page's own colour and font");
  ok(/isn&#39;t affiliated|isn't affiliated/.test(shown) && /Ask us to remove this page/.test(shown) && !shown.includes("{{email}}"), "its page has the not-affiliated line and a removal link to the site's address");
  const q = (await api("/api/admin/kits/bulk")).json;
  ok(q.counts.done === 1 && q.counts.skipped === 1 && q.counts.failed === 1 && q.computer?.seen, "the dashboard's queue shows the computer's work");
}

console.log(failed ? `\n${failed} check(s) failed` : "\nAll passed");
finish(failed ? 1 : 0);
