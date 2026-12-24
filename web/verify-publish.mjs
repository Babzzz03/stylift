// Publishing a few a day (web/kits.mjs, the Kits tab's "Publish automatically"): the checks an entry added in bulk
// must pass to be shown unseen, the schedule (spread over the day, never the day's whole share at once, never more
// than the number a day), oldest first, entries the admin hid left alone, fixing one that needed a look, "publish
// the next one now", IndexNow told about each new page, a restart, and the admin key in front of it all.
//   node web/verify-publish.mjs
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { createKits, openKitStore } from "./kits.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const ok = (c, m) => { if (!c) failed++; console.log(`  ${c ? "✓" : "✗"} ${m}`); };
const dir = mkdtempSync(join(tmpdir(), "sl-publish-"));
const finish = (code) => { rmSync(dir, { recursive: true, force: true }); process.exit(code); };
setTimeout(() => { console.log("timeout"); finish(2); }, 60000).unref();

// what the stand-in browser "reads" for each address
const jpeg = (bytes) => { const b = Buffer.alloc(bytes, 7); b[0] = 0xff; b[1] = 0xd8; b[2] = 0xff; return b.toString("base64"); };
const SITES = {
  "https://alpha.example/": { name: "Alpha" },
  "https://beta.example/": { name: "Beta" },
  "https://moment.example/": { name: "Just a moment..." },
  "https://gamma.example/": { name: "Gamma" },
  "https://blank.example/": { name: "Blank", shot: 7000 },
  "https://thin.example/": { name: "Thin", colours: 2, styles: 1 },
  "https://plain.example/": { name: "Plain", primary: false },
  "https://moved.example/": { name: "Moved", went: "https://www.elsewhere.example/login" },
  "https://delta.example/": { name: "Delta" },
};
const made = (url) => {
  const s = { shot: 30000, colours: 8, styles: 6, primary: true, went: url, ...SITES[url] };
  const color = Object.fromEntries(Array.from({ length: s.colours }, (_, i) => [i === 0 && s.primary ? "primary" : `c${i}`, { $value: "#5e6ad2" }]));
  const typography = Object.fromEntries(Array.from({ length: s.styles }, (_, i) => [`t${i}`, { $value: { fontFamily: "Inter", fontSize: `${16 + i * 4}px` } }]));
  const tokens = JSON.stringify({ color, fontFamily: { inter: { $value: "Inter, sans-serif" } }, typography, $extensions: { "org.stylelift": { name: s.name, url: s.went } } });
  return { designMd: `# ${s.name}: Design System\n`, tokens, tailwind: "@theme {}\n", css: ":root {}\n", shot: jpeg(s.shot), logo: null, seconds: 3, name: s.name, tagline: `${s.name} measured`, accent: "#5e6ad2" };
};
const told = [];
let clock = Date.UTC(2027, 0, 4, 9, 0, 0); // a Monday, 09:00 UTC
const store = await openKitStore({ dir });
// (a stand-in answer for the routes; a real one when a file or a page goes through the little server below)
const send = (res, status, body, type) => {
  if (typeof res.writeHead === "function") { res.writeHead(status, { "content-type": type || "application/json" }); return res.end(typeof body === "string" ? body : JSON.stringify(body)); }
  res.status = status; res.body = body; res.headersSent = true;
};
const options = {
  send, store, accounts: { isAdmin: () => true, find: () => null }, ledger: null, render: { page: (r, m, b) => b, headers: {}, site: "https://stylelift.org" },
  extract: async (url) => made(url), robots: null, now: () => clock, pause: 0, resume: 10, every: 1e9,
  announce: async (paths) => { told.push(...paths); return { ok: true, status: "IndexNow answered 202" }; },
};
let kits = createKits(options);
const req = (method, path, body) => Object.assign(Readable.from([Buffer.from(body === undefined ? "" : JSON.stringify(body))]), { method, url: path, headers: { "content-type": "application/json" } });
const call = async (method, path, body) => { const res = { headersSent: false }; await kits.handle(req(method, path, body), res, path, "127.0.0.1"); return res; };
const kitsNow = async () => (await call("GET", "/api/admin/kits")).body.kits;
const byTitle = async (t) => (await kitsNow()).find((k) => k.title === t);
const pub = async () => (await call("GET", "/api/admin/kits/publish")).body;
const at = (h, m = 0, day = 4) => Date.UTC(2027, 0, day, h, m, 0);
/** One more site through the queue, waited for until the queue says it's added (its files are written by then). */
const addSite = async (url, name) => {
  SITES[url] = { name };
  await call("POST", "/api/admin/kits/bulk", { text: url });
  await call("POST", "/api/admin/kits/bulk/run", { run: true });
  for (let i = 0; i < 300; i++) { const v = (await call("GET", "/api/admin/kits/bulk")).body; if (v.items.some((x) => x.url === url && x.status === "done")) break; await sleep(10); }
  await call("POST", "/api/admin/kits/bulk/run", { run: false });
};
const shownNames = async () => (await kitsNow()).filter((k) => k.bulk && k.published !== false).sort((a, b) => a.publishedAt.localeCompare(b.publishedAt) || a.title.localeCompare(b.title)).map((k) => k.title); // (in the order they went live)

console.log("Each entry is checked when it's made");
await call("POST", "/api/admin/kits/bulk", { text: Object.keys(SITES).join("\n") });
await call("POST", "/api/admin/kits/bulk/run", { run: true });
for (let i = 0; i < 300; i++) { const v = (await call("GET", "/api/admin/kits/bulk")).body; if (v.counts.done === Object.keys(SITES).length) break; await sleep(10); }
await call("POST", "/api/admin/kits/bulk/run", { run: false });
let list = await kitsNow();
const st = (t) => list.find((k) => k.title === t);
ok(["Alpha", "Beta", "Gamma", "Delta"].every((t) => st(t)?.auto === "ready" && st(t).published === false), "good pages are hidden and ready to publish");
ok(/block, sign in or error page/.test(st("Just a moment...")?.why.join(" ")), `a check page's name is caught: ${st("Just a moment...")?.why[0]}`);
ok(st("Blank")?.auto === "look" && /picture looks empty/.test(st("Blank").why.join(" ")), "an empty picture is caught");
ok(/Too little was measured \(2 colours, 1 text styles, 1 fonts\)/.test(st("Thin")?.why.join(" ")), "too little measured is caught");
ok(/No main button colour/.test(st("Plain")?.why.join(" ")), "no main button colour is caught");
ok(/opened elsewhere\.example instead of moved\.example/.test(st("Moved")?.why.join(" ")), "a site that opened another one is caught");
ok(!list.some((k) => !k.bulk && k.auto), "built-in kits aren't part of it");
let v = await pub();
ok(v.counts.ready === 4 && v.counts.look === 5 && v.counts.shown === 0 && !v.on, `the counts: ${JSON.stringify(v.counts)}, off to begin with`);
ok(v.perDay === 5, "five a day unless the admin changes it");

// a hidden entry's picture: not public, but the admin's page opens it by a signed link (through a real server)
const web = createServer(async (q, r) => { if (!(await kits.handle(q, r, new URL(q.url, "http://x").pathname, "127.0.0.1"))) { r.statusCode = 404; r.end(); } });
await new Promise((ready) => web.listen(0, "127.0.0.1", ready));
const base = `http://127.0.0.1:${web.address().port}`;
const beta = await byTitle("Beta");
const link = beta.preview?.poster || "";
ok((await fetch(`${base}/kits/${beta.slug}/media/${beta.files.find((f) => f.kind === "poster").id}`)).status === 404, "a hidden entry's picture isn't public");
const pic = await fetch(base + link);
const bytes = Buffer.from(await pic.arrayBuffer());
ok(/\?exp=\d+&sig=/.test(link) && pic.status === 200 && bytes[0] === 0xff && bytes[1] === 0xd8, "the admin's page opens it by a signed link");
ok((await fetch(base + link.replace(/sig=[^&]+/, "sig=forged"))).status === 404 && (await fetch(base + link.replace(/exp=\d+/, `exp=${clock + 99e9}`))).status === 404, "a forged or stretched link is refused");
web.close();

console.log("The schedule");
ok((await call("POST", "/api/admin/kits/publish", { perDay: 0 })).status === 400 && (await call("POST", "/api/admin/kits/publish", { perDay: 51 })).status === 400, "between 1 and 50 a day");
await call("POST", "/api/admin/kits/publish", { on: true, perDay: 4 }); // 4 a day: 00:00, 06:00, 12:00, 18:00
for (let i = 0; i < 150 && !(await shownNames()).length; i++) await sleep(20);
ok(JSON.stringify(await shownNames()) === '["Alpha"]', "turned on at 09:00: the oldest ready one goes live now, not the morning's two at once");
const alpha = await byTitle("Alpha");
ok(alpha.publishedAt === new Date(at(9)).toISOString() && alpha.shownBy === "schedule", "it's marked as shown by the schedule, with the time");
ok(told.includes(`/kits/${alpha.slug}`), "IndexNow is told about the new page");
v = await pub();
ok(v.on && v.today === 1 && v.next === new Date(at(12)).toISOString(), `the next one is due at 12:00 UTC (${v.next}), 1 shown today`);
ok(v.told?.ok && /202/.test(v.told.status) && v.recent[0]?.slug === alpha.slug, "the panel shows what IndexNow answered and what was shown lately");
clock = at(9, 5); await kits.tick();
clock = at(11, 59); await kits.tick();
ok((await shownNames()).length === 1, "nothing more before 12:00");
clock = at(12, 0); await kits.tick(); await kits.tick();
ok(JSON.stringify(await shownNames()) === '["Alpha","Beta"]', "at 12:00 the next oldest goes live, one only");
// the admin hides one that's waiting: the schedule leaves it alone
await call("POST", "/api/admin/kits/many", { slugs: [(await byTitle("Gamma")).slug], action: "hide" });
ok((await byTitle("Gamma")).auto === "held", "an entry the admin hides is kept hidden");
// the server slept from 12:00 until 23:00: it catches up one at a time, never past the day's number
clock = at(23, 0); await kits.tick(); await kits.tick(); await kits.tick();
ok(JSON.stringify(await shownNames()) === '["Alpha","Beta","Delta"]' && (await pub()).today === 3 && !(await pub()).next, "after a sleep it catches up, never more than 4 in the day, counting the one before 09:00 (Gamma, kept hidden, was skipped); nothing else is waiting");
const gallery = (await call("GET", "/kits")).body;
const pos = (t) => gallery.indexOf(`/kits/${list.find((k) => k.title === t).slug}"`);
ok(pos("Delta") > -1 && pos("Delta") < pos("Beta") && pos("Beta") < pos("Alpha"), "the gallery shows the newest shown first");
ok((await call("GET", `/kits/${(await byTitle("Delta")).slug}`)).status === 200, "and its page is live");

console.log("Nothing ready, fixing one, publishing one now");
clock = at(0, 1, 5); await kits.tick();
v = await pub();
ok(v.today === 0 && /Nothing is ready to show/.test(v.note) && !v.next, "a new day starts the count again; with nothing ready it says so");
const moment = await byTitle("Just a moment...");
await call("POST", `/api/admin/kits/${moment.slug}`, { title: "Moment Labs", published: false }); // the edit dialog sends published every time
let m2 = await byTitle("Moment Labs");
ok(m2.auto !== "held", "saving a waiting entry in the edit dialog doesn't take it out of the schedule");
await kits.tick();
ok((await shownNames()).includes("Moment Labs") && (await pub()).note === "", "renamed, it passes the checks and goes live (it was due: 00:00)");
ok((await call("POST", "/api/admin/kits/publish/next")).status === 409, "Publish the next one now: nothing ready says so");
// one of the entries that needed a look, shown by hand
const thin = await byTitle("Thin");
await call("POST", "/api/admin/kits/many", { slugs: [thin.slug], action: "show" });
ok((await byTitle("Thin")).published !== false && told.includes(`/kits/${thin.slug}`), "the admin can still show one that needed a look, and it's announced too");
// a new site arrives and is published at once by hand: it doesn't use up the day's share
await addSite("https://epsilon.example/", "Epsilon");
const before = (await pub()).today;
let r = await call("POST", "/api/admin/kits/publish/next");
ok(r.status === 200 && r.body.slug === (await byTitle("Epsilon")).slug && (await byTitle("Epsilon")).shownBy === "admin" && r.body.today === before, "Publish the next one now shows it at once, outside the day's count");

console.log("Hidden after being shown, off, a restart, unchecked entries");
await call("POST", `/api/admin/kits/${alpha.slug}`, { published: false });
ok((await byTitle("Alpha")).auto === "held", "switched off in the table after being shown: kept hidden");
await addSite("https://zeta.example/", "Zeta");
await call("POST", "/api/admin/kits/publish", { on: false });
clock = at(18, 0, 5); await kits.tick();
ok(!(await shownNames()).includes("Zeta"), "turned off, nothing is shown");
// an entry from before the checks existed: counted as not checked yet, then checked in the background
delete store.data.kits.find((k) => k.title === "Zeta").check;
v = await pub();
ok(v.counts.unchecked === 1, "an entry not checked yet is counted as such");
for (let i = 0; i < 150 && (await pub()).counts.ready !== 1; i++) await sleep(20);
ok((await pub()).counts.ready === 1, "and is checked in the background");
await call("POST", "/api/admin/kits/publish", { on: true });
kits = createKits(options); // the server starts again
await sleep(120);
ok((await pub()).on && (await pub()).perDay === 4, "a restart keeps the setting");
kits.wake();
for (let i = 0; i < 150 && !(await shownNames()).includes("Zeta"); i++) await sleep(20);
ok((await shownNames()).includes("Zeta") && !(await shownNames()).includes("Alpha") && !(await shownNames()).includes("Gamma"), "a visit wakes the schedule: Zeta goes live; the ones the admin hid stay hidden");
ok((await call("POST", "/api/admin/kits", { slug: "publish", title: "x" })).status === 409, "an entry can't take the address the schedule uses");
const locked = createKits({ ...options, accounts: { isAdmin: () => false, find: () => null } });
const res = { headersSent: false };
await locked.handle(req("POST", "/api/admin/kits/publish", { on: true }), res, "/api/admin/kits/publish", "1.2.3.4");
ok(res.status === 401, "without the admin key it doesn't answer");

console.log(failed ? `\n${failed} check(s) failed` : "\nAll passed");
finish(failed ? 1 : 0);
