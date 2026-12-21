// Sign-in for StyleLift accounts, so a plan follows the person to every device: a 6-digit code by email, or Google.
// Trying StyleLift needs no account; signing in is asked for when buying a plan (paystack.mjs) and offered in Studio.
//
//   GET  /api/auth/config   { email: true|false, google: "<client id>"|"" } (what this server can do)
//   POST /api/auth/start    { email } → a code is emailed (the answer never says whether the email has an account)
//   POST /api/auth/verify   { email, code } → { token, email, account } (Authorization: Bearer <this browser's token>,
//                           when it has one: a first sign-in keeps that account, its credits and its plan)
//   POST /api/auth/google   { credential, nonce } → the same, from a Google ID token
//   POST /api/auth/signout  (Bearer) → that token stops working
//
// Kept: the account's email; a code only as a hash, for 10 minutes and 5 tries. Settings: RESEND_API_KEY and
// STYLELIFT_AUTH_FROM ("StyleLift <hello@stylelift.org>") send the emails; GOOGLE_CLIENT_ID (comma separated for more
// than one) turns Google on. For development only (never on Render): STYLELIFT_AUTH_OUTBOX=<file> writes the emails to
// a file instead of sending them, STYLELIFT_GOOGLE_JWKS_URL replaces Google's signing keys (tests).
import { createHash, createPublicKey, createVerify, randomInt, timingSafeEqual } from "node:crypto";
import { appendFileSync } from "node:fs";
import { localEnv } from "./browserless.mjs";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const CODE_MS = 10 * 60000;
const TRIES = 5;
const sha = (s) => createHash("sha256").update(s).digest("hex");
const problem = (status, message, extra = {}) => Object.assign(new Error(message), { status, extra });

export function authSettings(env = { ...localEnv(), ...process.env }) {
  const dev = !env.RENDER;
  return {
    resendKey: /^re_[\w-]{8,}$/.test(env.RESEND_API_KEY || "") ? env.RESEND_API_KEY : "",
    from: String(env.STYLELIFT_AUTH_FROM || ""),
    outbox: dev ? String(env.STYLELIFT_AUTH_OUTBOX || "") : "",
    googleClientIds: String(env.GOOGLE_CLIENT_ID || "").split(",").map((s) => s.trim()).filter(Boolean),
    jwksUrl: (dev && env.STYLELIFT_GOOGLE_JWKS_URL) || "https://www.googleapis.com/oauth2/v3/certs",
  };
}

export function createAuth({ send, readBody, ledger, accounts, settings = authSettings(), now = Date.now, fetcher = fetch, log = (m) => console.error(m) }) {
  const emailOn = () => !!ledger && (!!(settings.resendKey && settings.from) || !!settings.outbox);
  const googleOn = () => !!ledger && settings.googleClientIds.length > 0;
  const seen = new Map();
  const limit = (key, most, ms) => {
    const t = (seen.get(key) || []).filter((x) => now() - x < ms);
    seen.set(key, t);
    if (t.length >= most) return false;
    t.push(now());
    return true;
  };
  setInterval(() => { for (const [k, t] of seen) if (t.every((x) => now() - x > 86400000)) seen.delete(k); }, 3600000).unref();
  const codes = () => {
    ledger.data.auth ||= { codes: {} };
    ledger.data.auth.codes ||= {};
    const c = ledger.data.auth.codes;
    for (const [k, v] of Object.entries(c)) if (v.expires < now()) delete c[k]; // old ones go
    return c;
  };
  const cleanEmail = (v) => {
    const email = String(v || "").trim().toLowerCase();
    if (!EMAIL.test(email) || email.length > 254) throw problem(400, "Enter a valid email address.");
    return email;
  };

  async function sendCode(email, code) {
    const subject = `Your StyleLift sign-in code: ${code}`;
    const text = `Your StyleLift sign-in code is ${code}\n\nIt works for 10 minutes. If you didn't ask for it, you can ignore this email.\n`;
    if (settings.outbox) {
      appendFileSync(settings.outbox, JSON.stringify({ to: email, subject, code, at: new Date(now()).toISOString() }) + "\n", { mode: 0o600 });
      return;
    }
    const html = `<div style="font:16px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;color:#0b0c11;max-width:460px">
<p>Your StyleLift sign-in code:</p>
<p style="font:700 34px/1 ui-monospace,Menlo,monospace;letter-spacing:6px;margin:18px 0">${code}</p>
<p style="color:#555b6a">It works for 10 minutes. If you didn't ask for it, you can ignore this email.</p></div>`;
    const r = await fetcher("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${settings.resendKey}`, "content-type": "application/json" },
      body: JSON.stringify({ from: settings.from, to: [email], subject, text, html }),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) throw new Error(`the email service answered ${r.status}`);
  }

  /** The account for this email: the one that has it, else this browser's account (kept, with its credits and plan),
   *  else a new one; and a new token for this device. */
  async function signInAs(email, currentId) {
    let id = ledger.findEmail(email);
    if (!id && currentId && Object.hasOwn(ledger.data.accounts, currentId) && !ledger.data.accounts[currentId].email) {
      const a = ledger.data.accounts[currentId];
      a.email = email;
      a.emailSince = new Date(now()).toISOString();
      await ledger.save();
      id = currentId;
    } else if (id && currentId && currentId !== id && ledger.data.accounts[currentId]?.plan !== "free") {
      log(`Sign-in: account ${currentId} (paid, no email) signed in as ${id}; its plan stays on ${currentId}`);
    }
    if (!id) id = await ledger.createFor(email);
    const token = await ledger.addToken(id);
    await accounts.signedIn?.(id, email); // (a partner's account gets the access its deal includes: partners.mjs)
    return { token, email, account: { id, ...(await ledger.view(id)) } };
  }

  // Google ID tokens: RS256, signed by one of Google's current keys, for one of our client ids, not expired
  let keys = { at: 0, list: [] };
  async function googleKeys(kid) {
    if (now() - keys.at > 3600000 || !keys.list.some((k) => k.kid === kid)) {
      const r = await fetcher(settings.jwksUrl, { signal: AbortSignal.timeout(10000) });
      const d = await r.json().catch(() => null);
      if (!r.ok || !Array.isArray(d?.keys)) throw problem(502, "Google's sign-in keys couldn't be read. Try again.");
      keys = { at: now(), list: d.keys };
    }
    return keys.list.find((k) => k.kid === kid);
  }
  const b64json = (s) => JSON.parse(Buffer.from(s, "base64url").toString("utf8"));
  async function googleEmail(credential, nonce) {
    const parts = String(credential || "").split(".");
    if (parts.length !== 3) throw problem(400, "Google sign-in didn't work. Try again.");
    let head, body;
    try { head = b64json(parts[0]); body = b64json(parts[1]); } catch { throw problem(400, "Google sign-in didn't work. Try again."); }
    if (head.alg !== "RS256" || !head.kid) throw problem(400, "Google sign-in didn't work. Try again.");
    const jwk = await googleKeys(head.kid);
    if (!jwk) throw problem(401, "Google sign-in couldn't be checked. Try again.");
    const v = createVerify("RSA-SHA256");
    v.update(`${parts[0]}.${parts[1]}`);
    if (!v.verify(createPublicKey({ key: jwk, format: "jwk" }), Buffer.from(parts[2], "base64url"))) throw problem(401, "Google sign-in couldn't be checked. Try again.");
    const t = now() / 1000;
    const issuerOk = body.iss === "accounts.google.com" || body.iss === "https://accounts.google.com";
    const audOk = settings.googleClientIds.includes(body.aud);
    if (!issuerOk || !audOk || !(body.exp > t) || (body.iat && body.iat > t + 300)) throw problem(401, "Google sign-in couldn't be checked. Try again.");
    if (nonce && body.nonce !== nonce) throw problem(401, "Google sign-in couldn't be checked. Try again.");
    if (body.email_verified !== true && body.email_verified !== "true") throw problem(403, "That Google account's email isn't verified.");
    return cleanEmail(body.email);
  }

  const json = async (req, max = 4096) => {
    if (!/^application\/json\b/i.test(req.headers["content-type"] || "")) throw problem(415, "Bad request.");
    try { return JSON.parse(await readBody(req, max)); } catch { throw problem(400, "Bad request."); }
  };

  return {
    emailOn,
    googleOn,
    async handle(req, res, path, ip) {
      if (!path.startsWith("/api/auth/")) return false;
      const reply = (status, body) => send(res, status, body, undefined, { "cache-control": "no-store" });
      try {
        if (path === "/api/auth/config" && req.method === "GET") {
          reply(200, { email: emailOn(), google: googleOn() ? settings.googleClientIds[0] : "" });
          return true;
        }
        if (req.method !== "POST") throw problem(405, "Not allowed.");
        if (!ledger) throw problem(503, "Accounts aren't set up on this server.", { code: "off" });
        if (path === "/api/auth/start") {
          if (!emailOn()) throw problem(503, "Email sign-in isn't set up on this server yet.", { code: "email_off" });
          const email = cleanEmail((await json(req)).email);
          if (!limit("ip:" + ip, 10, 3600000)) throw problem(429, "Too many sign-in emails from this connection. Try again in an hour.");
          if (!limit("email:" + email, 5, 3600000)) throw problem(429, "Too many codes for that email. Try again in an hour.");
          const code = String(randomInt(0, 1000000)).padStart(6, "0");
          codes()[sha(email)] = { hash: sha(`${email}:${code}`), expires: now() + CODE_MS, tries: 0 };
          await ledger.save();
          try { await sendCode(email, code); }
          catch (e) { log("Sign-in email failed: " + (e instanceof Error ? e.message : e)); throw problem(502, "The sign-in email couldn't be sent. Try again in a minute."); }
          reply(200, { sent: true, expiresIn: CODE_MS / 1000 });
          return true;
        }
        if (path === "/api/auth/verify") {
          const body = await json(req);
          const email = cleanEmail(body.email);
          const code = String(body.code || "").replace(/\s+/g, "");
          if (!/^\d{6}$/.test(code)) throw problem(400, "Enter the 6-digit code from the email.");
          if (!limit("verify:" + ip, 30, 3600000)) throw problem(429, "Too many tries from this connection. Try again in an hour.");
          const all = codes(), rec = all[sha(email)];
          if (!rec) throw problem(400, "That code has expired. Send a new one.", { code: "expired" });
          if (rec.tries >= TRIES) { delete all[sha(email)]; await ledger.save(); throw problem(429, "Too many wrong codes. Send a new one.", { code: "expired" }); }
          const want = Buffer.from(rec.hash), got = Buffer.from(sha(`${email}:${code}`));
          if (!timingSafeEqual(want, got)) {
            rec.tries++;
            await ledger.save();
            throw problem(400, rec.tries >= TRIES ? "Too many wrong codes. Send a new one." : "That code isn't right. Check the email and try again.", { code: rec.tries >= TRIES ? "expired" : "wrong" });
          }
          delete all[sha(email)];
          await ledger.save();
          reply(200, await signInAs(email, accounts.find(req)));
          return true;
        }
        if (path === "/api/auth/google") {
          if (!googleOn()) throw problem(503, "Google sign-in isn't set up on this server yet.", { code: "google_off" });
          if (!limit("google:" + ip, 30, 3600000)) throw problem(429, "Too many sign-ins from this connection. Try again in an hour.");
          const body = await json(req, 8192);
          const email = await googleEmail(body.credential, String(body.nonce || ""));
          reply(200, await signInAs(email, accounts.find(req)));
          return true;
        }
        if (path === "/api/auth/signout") {
          const token = /^Bearer (\S{20,100})$/.exec(req.headers.authorization || "")?.[1] || "";
          await ledger.dropToken(token);
          reply(200, { signedOut: true });
          return true;
        }
        throw problem(404, "Not found.");
      } catch (e) {
        if (!e?.status) log("Sign-in request failed: " + (e?.stack || e));
        reply(e?.status || 500, { error: e?.status ? e.message : "Something went wrong. Please try again.", ...(e?.extra || {}) });
        return true;
      }
    },
  };
}
