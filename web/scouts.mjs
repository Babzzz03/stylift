// Scouts: people who bring creators to StyleLift's partner program, and earn on the subscribers those creators bring.
// A scout has a link of their own (https://stylelift.org/partners/apply?via=<code>): a creator who opens it and applies
// is marked as theirs. The admin reads the application, agrees a deal with the creator and makes them a partner (the
// scout comes along), or links an existing partner to a scout by hand. Each scout signs in at /scouts with their email
// and sees their link, the creators they brought, those creators' subscribers, what they've earned and their payouts.
// Partners keep their own dashboard (/partners, partners.mjs); a person can be both.
//
//   GET  /api/scouts/check?code=<code>      → { ok, name }: is this a scout's code (the application page says who)
//   POST /api/scouts/visit  { code }         a visit to the application page through a scout's link
//   POST /api/scouts/apply  { name, email, where, audience, note, via }   a creator asks to become a partner
//   GET  /api/scouts/me     (Bearer)         the signed-in scout's own dashboard
//   POST /api/scouts/payout (Bearer)         the scout asks to be paid what they're owed (from their minimum up)
//   Admin (Authorization: Bearer STYLELIFT_ADMIN_KEY):
//   GET  /api/admin/scouts                   every scout with their numbers, every application, the partners to link
//   POST /api/admin/scouts  { name, email, code, per, bonus, minPayout, note }
//   GET  /api/admin/scouts/<id>              one scout: numbers, creators, applications, payouts
//   POST /api/admin/scouts/<id>              change it (the same fields, and status: active, paused or ended)
//   POST /api/admin/scouts/<id>/payouts      { amount, date, method, note }: a payout made outside StyleLift; { remove }
//   POST /api/admin/scouts/<id>/creators     { partner, action: "add" | "remove" }: link a partner to this scout
//   POST /api/admin/scouts/applications/<id> { action: "decline" | "reopen" | "remove" }
//   (making an application a partner is POST /api/admin/partners with { scout, application }: partners.mjs)
//
// The deal, per scout (dollars, kept in cents):
//   per        for every verified subscriber of every creator they brought ($2 by default), with no limit: it isn't
//              held to the creator's own target or cap.
//   bonus      once, as soon as the first of those subscribers is verified ($5 by default), paid with the first payout.
//   minPayout  the scout can ask for a payout once what they're owed reaches it ($5 by default).
// A verified subscriber is the partner program's own (partners.mjs): someone the creator referred who paid for Pro or
// Team, wasn't refunded in full, and whose first payment is older than the creator's hold. For a scout it's always a
// paying subscriber, whatever the creator's own deal pays for; only payments from when the creator was linked to the
// scout count, and none after the scout's partnership ended. Test payments count only off Render (partnerSettings).
// Kept: each scout's deal, payouts and payout request, link visits per day; on a partner, which scout and since when;
// each application as the creator typed it, and a salted hash of the connection it came from. No IP addresses.
// Settings: those of partners.mjs; STYLELIFT_NOTIFY_EMAIL (else STYLELIFT_CONTACT_EMAIL) gets an email when a creator
// applies or a scout asks for a payout (sent with RESEND_API_KEY and STYLELIFT_AUTH_FROM, like the sign-in codes).
import { appendFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { localEnv } from "./browserless.mjs";
import { BOT, partnerSettings, referralState, samePerson } from "./partners.mjs";

const DAY = 86400000;
const CODE = /^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** How big the creator's audience is, as the application form asks it. */
export const AUDIENCE = { s: "Under 5,000", m: "5,000 to 50,000", l: "50,000 to 250,000", xl: "Over 250,000" };
const MAX_APPLICATIONS = 500; // (kept in the account store: declined ones make room first)
const sha = (s) => createHash("sha256").update(s).digest("hex");
const problem = (status, message, extra = {}) => Object.assign(new Error(message), { status, extra });
const iso = (t) => new Date(t).toISOString();
const dayOf = (t) => iso(t).slice(0, 10);
const usd = (c) => `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

export function scoutSettings(env = { ...localEnv(), ...process.env }) {
  const dev = !env.RENDER;
  const to = String(env.STYLELIFT_NOTIFY_EMAIL || env.STYLELIFT_CONTACT_EMAIL || "stylelift01@gmail.com").trim();
  return {
    ...partnerSettings(env),
    mail: {
      key: /^re_[\w-]{8,}$/.test(env.RESEND_API_KEY || "") ? env.RESEND_API_KEY : "",
      from: String(env.STYLELIFT_AUTH_FROM || ""),
      outbox: dev ? String(env.STYLELIFT_AUTH_OUTBOX || "") : "",
      to: EMAIL.test(to) ? to : "",
    },
  };
}

/** What a scout's deal says, in a line. */
export const scoutDealText = (s) => `${usd(s.per)} for every verified subscriber your creators bring${s.bonus ? `, plus ${usd(s.bonus)} with your first payout` : ""}`;

/** Everything about one scout: each creator they brought with that creator's subscribers, the applications through their
 *  link, the totals, what they've earned and the last 30 days. */
export function scoutSummary(ledger, scout, { now, countTest }) {
  const partners = Object.values(ledger.data.partners?.list || {}).filter((p) => p.scout?.id === scout.id)
    .sort((x, y) => String(x.scout.at).localeCompare(String(y.scout.at)));
  const theirs = new Map(partners.map((p) => [p.id, []]));
  for (const a of Object.values(ledger.data.accounts)) {
    const list = a.referral && !a.referral.rejected ? theirs.get(a.referral.partner) : null;
    if (list) list.push(a);
  }
  const until = scout.status === "ended" && scout.endedAt ? Date.parse(scout.endedAt) : Infinity;
  const series = [];
  for (let i = 29; i >= 0; i--) series.push({ day: dayOf(now - i * DAY), subscribers: 0, verified: 0, applications: 0 });
  const at = new Map(series.map((x) => [x.day, x]));
  const creators = partners.map((p) => {
    const from = Date.parse(p.scout.at);
    const c = { id: p.id, name: p.name, code: p.code, status: p.status, since: p.scout.at, signups: 0, subscribers: 0, verified: 0, pending: 0, nextVerified: "" };
    for (const a of theirs.get(p.id)) {
      // (a paying subscriber for the scout, whatever the creator's own deal counts)
      const s = referralState(a, { ...p, pays: "paid" }, { now, countTest });
      if (s.signup && Date.parse(a.referral.at) >= from) c.signups++;
      if (!s.subscribed) continue;
      const t = Date.parse(s.subscribedAt);
      if (t < from || t > until) continue;
      c.subscribers++;
      if (s.verified) c.verified++;
      else {
        c.pending++;
        if (!c.nextVerified || s.verifiesOn < c.nextVerified) c.nextVerified = s.verifiesOn;
      }
      const d = at.get(s.subscribedAt.slice(0, 10));
      if (d) d.subscribers++;
      if (s.verified && s.verifiesOn) { const v = at.get(s.verifiesOn.slice(0, 10)); if (v) v.verified++; }
    }
    c.earned = scout.per * c.verified;
    return c;
  });
  const applications = Object.values(ledger.data.scouts?.applications || {}).filter((x) => x.scout === scout.id)
    .sort((x, y) => String(y.at).localeCompare(String(x.at)));
  for (const x of applications) { const d = at.get(String(x.at).slice(0, 10)); if (d) d.applications++; }
  const total = (k) => creators.reduce((n, c) => n + c[k], 0);
  const verified = total("verified"), pending = total("pending");
  const commission = scout.per * verified;
  const bonus = verified > 0 ? scout.bonus : 0;
  const earned = commission + bonus;
  const paid = (scout.payouts || []).reduce((n, x) => n + (x.amount || 0), 0);
  const owed = Math.max(0, earned - paid);
  const days = ledger.data.scouts?.days?.[scout.id] || {};
  let visits = 0, visitors = 0, visits30 = 0, visitors30 = 0;
  for (const [d, c] of Object.entries(days)) {
    visits += c.visits || 0;
    visitors += c.visitors || 0;
    if (d >= series[0].day) { visits30 += c.visits || 0; visitors30 += c.visitors || 0; }
  }
  return {
    creators,
    applications,
    series,
    stats: {
      visits, visitors, visits30, visitors30,
      applications: applications.length,
      waiting: applications.filter((x) => x.status === "new").length,
      creators: creators.length,
      activeCreators: creators.filter((c) => c.status === "active").length,
      signups: total("signups"),
      subscribers: total("subscribers"),
      verified,
      pending,
      commission,
      bonus,
      bonusWaiting: verified ? 0 : scout.bonus,
      earned,
      pendingEarnings: scout.per * pending + (!verified && pending ? scout.bonus : 0),
      paid,
      owed,
      minPayout: scout.minPayout,
      canAsk: owed > 0 && owed >= scout.minPayout && !scout.request,
      currency: "USD",
    },
  };
}

export function createScouts({ send, readBody, ledger, accounts, settings = scoutSettings(), now = Date.now, fetcher = fetch, log = (m) => console.error(m) }) {
  const seen = new Map();
  const limit = (key, most, ms) => {
    const t = (seen.get(key) || []).filter((x) => now() - x < ms);
    seen.set(key, t);
    if (t.length >= most) return false;
    t.push(now());
    return true;
  };
  setInterval(() => { for (const [k, t] of seen) if (t.every((x) => now() - x > DAY)) seen.delete(k); }, 3600000).unref();
  const visitsToday = { day: "", keys: new Set(), salt: randomBytes(16).toString("hex") };
  let later = null;
  const saveSoon = () => {
    if (later) return;
    later = setTimeout(() => { later = null; Promise.resolve(ledger.save()).catch((e) => log("Scout visits weren't saved: " + (e?.message || e))); }, 10000);
    later.unref?.();
  };
  const flush = async () => { if (later) { clearTimeout(later); later = null; await ledger.save(); } };

  const data = () => {
    const d = (ledger.data.scouts ||= {});
    d.list ||= {};
    d.applications ||= {};
    d.days ||= {};
    d.salt ||= randomBytes(16).toString("hex");
    return d;
  };
  const all = () => Object.values(data().list);
  const partnerList = () => (ledger.data.partners ||= {}).list || {};
  const byCode = (code) => {
    const c = String(code || "").trim().toLowerCase();
    return CODE.test(c) ? all().find((s) => s.code === c) || null : null;
  };
  const byEmail = (email) => {
    const e = String(email || "").trim().toLowerCase();
    return e ? all().find((s) => s.email === e) || null : null;
  };
  const netOf = (ip) => (ip ? sha(`${data().salt}:${ip}`).slice(0, 16) : "");
  const link = (s) => `${settings.site}/partners/apply?via=${s.code}`;
  const sum = (s) => scoutSummary(ledger, s, { now: now(), countTest: settings.countTest });
  const card = (s) => ({
    id: s.id, name: s.name, code: s.code, status: s.status, per: s.per, bonus: s.bonus, minPayout: s.minPayout,
    dealText: scoutDealText(s), link: link(s), createdAt: s.createdAt, endedAt: s.endedAt || "",
  });

  /** An email to StyleLift (a creator applied, a scout asks for a payout). Never fails what asked for it. */
  async function notify(subject, text) {
    const m = settings.mail;
    try {
      if (!m.to) return;
      if (m.outbox) { appendFileSync(m.outbox, JSON.stringify({ to: m.to, subject, text, at: iso(now()) }) + "\n", { mode: 0o600 }); return; }
      if (!m.key || !m.from) return;
      const r = await fetcher("https://api.resend.com/emails", {
        method: "POST",
        headers: { authorization: `Bearer ${m.key}`, "content-type": "application/json" },
        body: JSON.stringify({ from: m.from, to: [m.to], subject, text }),
        signal: AbortSignal.timeout(15000),
      });
      if (!r.ok) throw new Error(`the email service answered ${r.status}`);
    } catch (e) { log("A StyleLift notice wasn't emailed: " + (e?.message || e)); }
  }

  // ── a creator applies ──
  const clip = (v, max) => String(v ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max);
  async function apply(b, ip) {
    if (clip(b.company, 200)) return { ok: true }; // (a field people never see: filled in, it's a bot; told it worked)
    const name = clip(b.name, 80);
    if (name.length < 2) throw problem(400, "Tell us your name.");
    const email = clip(b.email, 254).toLowerCase();
    if (!EMAIL.test(email)) throw problem(400, "Enter an email we can reply to.");
    const where = clip(b.where, 200);
    if (where.length < 3) throw problem(400, "Tell us where people follow you: a link, or your handle and the platform.");
    const audience = Object.hasOwn(AUDIENCE, b.audience) ? b.audience : "";
    const note = String(b.note ?? "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, " ").trim().slice(0, 1000);
    const scout = byCode(b.via);
    const via = scout && scout.status === "active" && samePerson(scout.email) !== samePerson(email) ? scout.id : null;
    const apps = data().applications;
    // the same person applying again changes their open application (the first scout keeps it)
    const again = Object.values(apps).find((x) => x.status === "new" && samePerson(x.email) === samePerson(email));
    if (again) {
      Object.assign(again, { name, email, where, audience, note, updatedAt: iso(now()) });
      if (!again.scout && via) again.scout = via;
      await ledger.save();
      return { ok: true, name: name.split(/\s+/)[0] };
    }
    if (!limit("apply:" + ip, 5, 3600000)) throw problem(429, "That's a lot of applications from one connection. Try again in an hour.");
    if (Object.keys(apps).length >= MAX_APPLICATIONS) {
      const old = Object.values(apps).filter((x) => x.status === "declined").sort((x, y) => String(x.at).localeCompare(String(y.at)));
      for (const x of old.slice(0, Object.keys(apps).length - MAX_APPLICATIONS + 1)) delete apps[x.id];
      if (Object.keys(apps).length >= MAX_APPLICATIONS) throw problem(503, "We can't take applications here right now. Please write to us instead.");
    }
    const id = randomBytes(6).toString("base64url");
    apps[id] = { id, name, email, where, audience, note, scout: via, status: "new", at: iso(now()), ip: netOf(ip) };
    await ledger.save();
    const by = via ? data().list[via] : null;
    void notify(`New partner application: ${name}`, [
      `${name} (${email}) applied to be a StyleLift partner.`, "",
      `Where people follow them: ${where}`, audience ? `Audience: ${AUDIENCE[audience]}` : "",
      by ? `Introduced by ${by.name} (scout ${by.code})` : "", note ? `\nTheir note:\n${note}` : "", "",
      `Read it in the admin dashboard: ${settings.site}/admin (Scouts).`,
    ].filter((l) => l !== "").join("\n"));
    return { ok: true, name: name.split(/\s+/)[0] };
  }

  // ── the admin's side ──
  const money = (v, what) => {
    const n = Math.round(Number(v) * 100);
    if (v === "" || v === null || !Number.isFinite(n) || n < 0 || n > 100000000) throw problem(400, `Enter ${what} in dollars, like 2 or 5.`);
    return n;
  };
  function readScout(b, old = null) {
    const text = (k, max, or = "") => (k in b ? String(b[k] ?? "").trim().slice(0, max) : or);
    const name = text("name", 80, old?.name);
    if (!name) throw problem(400, "Give the scout a name.");
    const email = text("email", 254, old?.email).toLowerCase();
    if (!EMAIL.test(email)) throw problem(400, "Enter the scout's email: it's how they sign in to their dashboard.");
    const code = text("code", 32, old?.code).toLowerCase();
    if (!CODE.test(code)) throw problem(400, "A code is 3 to 32 lower case letters, numbers or dashes, like tolu or tolu-designs.");
    const per = "per" in b ? money(b.per, "what each verified subscriber pays") : old?.per ?? 200;
    if (!per) throw problem(400, "Enter what each verified subscriber pays the scout.");
    const bonus = "bonus" in b ? money(b.bonus, "the bonus") : old?.bonus ?? 500;
    const minPayout = "minPayout" in b ? money(b.minPayout, "the smallest payout") : old?.minPayout ?? 500;
    const status = old ? (["active", "paused", "ended"].includes(b.status) ? b.status : old.status) : "active";
    const note = text("note", 500, old?.note || "");
    const other = (s) => !old || s.id !== old.id;
    if (all().some((s) => other(s) && s.code === code)) throw problem(409, `The code ${code} belongs to another scout.`);
    if (all().some((s) => other(s) && s.email === email)) throw problem(409, "Another scout already uses that email.");
    return { name, email, code, per, bonus, minPayout, status, note };
  }
  function application(x) {
    const scout = x.scout ? data().list[x.scout] : null, partner = x.partner ? partnerList()[x.partner] : null;
    const existing = !partner ? Object.values(partnerList()).find((p) => samePerson(p.email) === samePerson(x.email)) : null;
    return {
      id: x.id, name: x.name, email: x.email, where: x.where, audience: AUDIENCE[x.audience] || "", note: x.note, at: x.at, updatedAt: x.updatedAt || "",
      status: x.status, scout: scout ? { id: scout.id, name: scout.name, code: scout.code } : null,
      partner: partner ? { id: partner.id, name: partner.name, code: partner.code } : null,
      alreadyPartner: existing ? { id: existing.id, name: existing.name } : null,
    };
  }
  function adminDetail(s) {
    const r = sum(s);
    const emails = new Map(Object.values(partnerList()).map((p) => [p.id, p.email]));
    return {
      ...card(s), email: s.email, note: s.note, request: s.request || null,
      stats: r.stats, series: r.series,
      creators: r.creators.map((c) => ({ ...c, email: emails.get(c.id) || "" })),
      applications: r.applications.map(application),
      payouts: [...(s.payouts || [])].reverse(),
      settings: { countTest: settings.countTest },
    };
  }
  async function adminRoute(req, path, ip) {
    if (!accounts.adminOn()) throw problem(503, "The admin dashboard isn't configured on this server.", { code: "admin_off" });
    if (!accounts.isAdmin(req, ip)) throw problem(401, "Admin access wasn't accepted.", { code: "admin_auth" });
    const body = async () => {
      try { return JSON.parse((await readBody(req, 4000)) || "{}"); } catch { throw problem(400, "Bad request."); }
    };
    const list = data().list;
    if (path === "/api/admin/scouts") {
      if (req.method === "GET") {
        const scouts = all().sort((x, y) => String(y.createdAt).localeCompare(String(x.createdAt))).map((s) => ({ ...card(s), email: s.email, note: s.note, request: s.request || null, stats: sum(s).stats }));
        const total = (k) => scouts.reduce((n, s) => n + (s.stats[k] || 0), 0);
        const applications = Object.values(data().applications).sort((x, y) => (x.status === "new") - (y.status === "new") || String(x.at).localeCompare(String(y.at))).reverse().map(application);
        return [200, {
          scouts,
          totals: { scouts: scouts.length, active: scouts.filter((s) => s.status === "active").length, creators: total("creators"), subscribers: total("subscribers"), verified: total("verified"), pending: total("pending"), earned: total("earned"), owed: total("owed"), paid: total("paid"), asks: scouts.filter((s) => s.request).length, waiting: applications.filter((x) => x.status === "new").length },
          applications,
          partners: Object.values(partnerList()).map((p) => ({ id: p.id, name: p.name, code: p.code, status: p.status, scout: p.scout?.id || null })),
          settings: { countTest: settings.countTest, site: settings.site },
        }];
      }
      if (req.method === "POST") {
        const fields = readScout(await body());
        const id = randomBytes(6).toString("base64url");
        list[id] = { id, ...fields, createdAt: iso(now()), payouts: [], request: null };
        await ledger.save();
        await ledger.logAdmin("scout", "scout:" + id, `added ${fields.code}: ${scoutDealText(list[id])}`);
        return [201, adminDetail(list[id])];
      }
      throw problem(405, "Not allowed.");
    }
    const ap = /^\/api\/admin\/scouts\/applications\/([\w-]{6,16})$/.exec(path);
    if (ap) {
      const apps = data().applications, x = apps[ap[1]];
      if (!x || !Object.hasOwn(apps, ap[1])) throw problem(404, "No such application.");
      if (req.method !== "POST") throw problem(405, "Not allowed.");
      const b = await body();
      if (b.action === "decline") Object.assign(x, { status: "declined", decidedAt: iso(now()) });
      else if (b.action === "reopen") { if (x.partner) throw problem(409, "That application is already a partner."); Object.assign(x, { status: "new" }); delete x.decidedAt; }
      else if (b.action === "remove") delete apps[x.id];
      else throw problem(400, "Choose decline, reopen or remove.");
      await ledger.save();
      await ledger.logAdmin("partner application", "application:" + x.id, `${b.action} ${x.name}`);
      return [200, { ok: true }];
    }
    const m = /^\/api\/admin\/scouts\/([\w-]{6,16})(?:\/(payouts|creators))?$/.exec(path);
    if (!m || !Object.hasOwn(list, m[1])) throw problem(404, "No such scout.");
    const s = list[m[1]];
    if (!m[2]) {
      if (req.method === "GET") return [200, adminDetail(s)];
      if (req.method !== "POST") throw problem(405, "Not allowed.");
      const before = scoutDealText(s), code = s.code, status = s.status;
      Object.assign(s, readScout(await body(), s));
      if (s.status === "ended" && status !== "ended") s.endedAt = iso(now());
      if (s.status !== "ended") delete s.endedAt;
      await ledger.save();
      const changes = [code !== s.code ? `code ${code} → ${s.code}` : "", before !== scoutDealText(s) ? scoutDealText(s) : "", status !== s.status ? s.status : ""].filter(Boolean).join(", ");
      await ledger.logAdmin("scout", "scout:" + s.id, `changed ${s.code}${changes ? `: ${changes}` : ""}`);
      return [200, adminDetail(s)];
    }
    if (req.method !== "POST") throw problem(405, "Not allowed.");
    const b = await body();
    if (m[2] === "payouts") {
      if (b.remove) {
        const was = (s.payouts || []).find((x) => x.id === String(b.remove));
        if (!was) throw problem(404, "That payout isn't on this scout.");
        s.payouts = s.payouts.filter((x) => x !== was);
        await ledger.save();
        await ledger.logAdmin("scout payout", "scout:" + s.id, `removed ${usd(was.amount)}`);
        return [200, adminDetail(s)];
      }
      const amount = money(b.amount, "the payout");
      if (!amount) throw problem(400, "Enter how much was paid.");
      const on = /^\d{4}-\d{2}-\d{2}$/.test(String(b.date || "")) && Date.parse(b.date) <= now() + DAY ? iso(Date.parse(b.date)) : iso(now());
      s.payouts = [...(s.payouts || []), { id: randomBytes(6).toString("base64url"), amount, at: on, method: String(b.method || "").trim().slice(0, 40), note: String(b.note || "").trim().slice(0, 200) }];
      s.request = null; // (paid: the request is answered)
      await ledger.save();
      await ledger.logAdmin("scout payout", "scout:" + s.id, `paid ${usd(amount)}${b.method ? ` by ${String(b.method).slice(0, 40)}` : ""}`);
      return [200, adminDetail(s)];
    }
    // creators: link a partner to this scout, or unlink one
    const p = partnerList()[String(b.partner || "")];
    if (!p || !Object.hasOwn(partnerList(), String(b.partner))) throw problem(404, "No such partner.");
    if (b.action === "add") {
      if (p.scout?.id === s.id) return [200, adminDetail(s)];
      if (p.scout && list[p.scout.id]) throw problem(409, `${p.name} was brought by ${list[p.scout.id].name}. Unlink them there first.`);
      if (samePerson(p.email) === samePerson(s.email)) throw problem(400, "A scout isn't paid for their own partnership.");
      p.scout = { id: s.id, at: iso(now()) };
    } else if (b.action === "remove") {
      if (p.scout?.id !== s.id) throw problem(404, "That partner isn't one of this scout's creators.");
      delete p.scout;
    } else throw problem(400, "Choose add or remove.");
    await ledger.save();
    await ledger.logAdmin("scout creator", "scout:" + s.id, `${b.action === "add" ? "linked" : "unlinked"} partner ${p.code}`);
    return [200, adminDetail(s)];
  }

  // ── the scout's own dashboard ──
  const STATUS = { new: "Waiting for a reply", partner: "Partner", declined: "Not a fit for now" };
  function scoutView(s) {
    const r = sum(s);
    const partner = Object.values(partnerList()).find((p) => p.email === s.email);
    return {
      scout: card(s),
      stats: r.stats,
      series: r.series,
      creators: r.creators.map(({ name, code, status, since, signups, subscribers, verified, pending, nextVerified, earned }) => ({ name, code, status, since, signups, subscribers, verified, pending, nextVerified, earned })),
      // (who applied through them, as they gave their name: never their email or note)
      applications: r.applications.slice(0, 300).map((x) => ({ name: x.name, at: x.at, status: x.status, label: STATUS[x.status] || x.status })),
      payouts: [...(s.payouts || [])].reverse().map(({ amount, at, method }) => ({ amount, at, method })),
      request: s.request ? { at: s.request.at, amount: s.request.amount } : null,
      alsoPartner: !!partner,
    };
  }

  return {
    flush,
    async handle(req, res, path, ip) {
      const admin = path === "/api/admin/scouts" || path.startsWith("/api/admin/scouts/");
      if (!admin && !path.startsWith("/api/scouts/")) return false;
      const reply = (status, body) => { send(res, status, body, undefined, { "cache-control": "no-store" }); return true; };
      const json = async (max) => { try { return JSON.parse((await readBody(req, max)) || "{}"); } catch { throw problem(400, "Bad request."); } };
      try {
        if (!ledger) throw problem(503, "Accounts aren't set up on this server.", { code: "off" });
        if (req.method === "POST" && !/^application\/json\b/i.test(req.headers["content-type"] || "")) throw problem(415, "Bad request.");
        if (admin) { const [status, body] = await adminRoute(req, path, ip); return reply(status, body); }
        if (path === "/api/scouts/check" && req.method === "GET") {
          if (!limit("check:" + ip, 30, 60000)) throw problem(429, "Too many tries. Wait a minute.");
          const s = byCode(new URL(req.url || path, "http://local").searchParams.get("code"));
          return s && s.status === "active" ? reply(200, { ok: true, name: s.name }) : reply(404, { ok: false });
        }
        if (path === "/api/scouts/visit" && req.method === "POST") {
          if (!limit("visit:" + ip, 60, 3600000)) return reply(429, { ok: false });
          const s = byCode((await json(500)).code);
          if (!s || s.status !== "active") return reply(404, { ok: false });
          if (!BOT.test(String(req.headers["user-agent"] || ""))) {
            const day = dayOf(now());
            if (visitsToday.day !== day) Object.assign(visitsToday, { day, keys: new Set() });
            const days = (data().days[s.id] ||= {});
            const c = (days[day] ||= { visits: 0, visitors: 0 });
            c.visits++;
            const who = sha(`${visitsToday.salt}:${s.id}:${ip}:${req.headers["user-agent"] || ""}`);
            if (!visitsToday.keys.has(who)) { visitsToday.keys.add(who); c.visitors++; }
            const keys = Object.keys(days);
            if (keys.length > 400) for (const k of keys.sort().slice(0, keys.length - 400)) delete days[k];
            saveSoon();
          }
          return reply(200, { ok: true, name: s.name });
        }
        if (path === "/api/scouts/apply" && req.method === "POST") {
          if (!limit("try:" + ip, 30, 3600000)) throw problem(429, "Too many tries from this connection. Try again in an hour.");
          return reply(200, await apply(await json(4000), ip));
        }
        const id = accounts.find(req);
        if (!id) throw problem(401, "Sign in to StyleLift first.", { code: "account" });
        const email = ledger.data.accounts[id]?.email;
        if (!email) throw problem(401, "Sign in with your email first.", { code: "signin" });
        const s = byEmail(email);
        if (path === "/api/scouts/me" && req.method === "GET") {
          if (!s) throw problem(404, "This email isn't set up as a StyleLift scout.", { code: "not_scout", email });
          return reply(200, scoutView(s));
        }
        if (path === "/api/scouts/payout" && req.method === "POST") {
          if (!s) throw problem(404, "This email isn't set up as a StyleLift scout.", { code: "not_scout", email });
          if (!limit("payout:" + s.id, 5, 3600000)) throw problem(429, "Too many tries. Try again in an hour.");
          const st = sum(s).stats;
          if (s.request) throw problem(409, `You asked for ${usd(s.request.amount)} on ${s.request.at.slice(0, 10)}. It's on its way.`);
          if (!st.owed || st.owed < s.minPayout) throw problem(400, `Payouts start at ${usd(s.minPayout)}. You're owed ${usd(st.owed)} so far.`);
          s.request = { at: iso(now()), amount: st.owed };
          await ledger.save();
          await ledger.logAdmin("scout payout request", "scout:" + s.id, `${s.code} asked for ${usd(st.owed)}`);
          void notify(`Payout request: ${s.name}, ${usd(st.owed)}`, [
            `${s.name} (scout ${s.code}, ${s.email}) asked to be paid ${usd(st.owed)}.`, "",
            `Earned ${usd(st.earned)} (${st.verified} verified subscribers${st.bonus ? `, with the ${usd(st.bonus)} bonus` : ""}), paid ${usd(st.paid)} so far.`,
            `Pay them the way you agreed, then record the payout in ${settings.site}/admin (Scouts) so it shows on their dashboard.`,
          ].join("\n"));
          return reply(200, scoutView(s));
        }
        throw problem(404, "Not found.");
      } catch (e) {
        if (!e?.status) log("Scout request failed: " + (e?.stack || e));
        return reply(e?.status || 500, { error: e?.status ? e.message : "Something went wrong. Please try again.", ...(e?.extra || {}) });
      }
    },
  };
}
