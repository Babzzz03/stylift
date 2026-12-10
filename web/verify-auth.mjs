// Sign-in (web/auth.mjs), run for real on a server of its own: a code by email (written to a test outbox, never sent),
// wrong and used-up codes, a first sign-in keeping this browser's account, a second device reaching the same account,
// Google ID tokens (checked against a stand-in for Google's signing keys), signing out, and the admin seeing who it is.
//   node web/verify-auth.mjs
import { spawn } from "node:child_process";
import { createSign, generateKeyPairSync } from "node:crypto";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const ok = (c, m) => { if (!c) failed++; console.log(`  ${c ? "✓" : "✗"} ${m}`); };

// a stand-in for Google's signing keys, and ID tokens signed with them
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const other = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwks = { keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" }] };
const keySrv = createServer((q, s) => { s.writeHead(200, { "content-type": "application/json" }); s.end(JSON.stringify(jwks)); }).listen(0, "127.0.0.1");
await new Promise((r) => keySrv.once("listening", r));
const CLIENT = "test-client.apps.googleusercontent.com";
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const idToken = (claims, key = privateKey, kid = "k1") => {
  const head = b64({ alg: "RS256", kid, typ: "JWT" }), body = b64(claims);
  const sig = createSign("RSA-SHA256").update(`${head}.${body}`).sign(key).toString("base64url");
  return `${head}.${body}.${sig}`;
};
const t = Math.floor(Date.now() / 1000);
const claims = (extra = {}) => ({ iss: "https://accounts.google.com", aud: CLIENT, sub: "1234567890", email: "ada@example.com", email_verified: true, iat: t, exp: t + 600, nonce: "n-1", ...extra });

const dir = mkdtempSync(join(tmpdir(), "sl-auth-data-"));
const outbox = join(dir, "outbox.jsonl");
const ADMIN = "admin-key-for-tests-0123456789";
const port = 8700 + Math.floor(Math.random() * 90);
const server = spawn(process.execPath, [join(here, "server.mjs"), "--port", String(port)], {
  stdio: "ignore",
  env: { ...process.env, MONGODB_URI: "", PAYSTACK_TEST_SECRET_KEY: "", PAYSTACK_LIVE_SECRET_KEY: "", RESEND_API_KEY: "", RENDER: "", STYLELIFT_DATA_DIR: dir,
    STYLELIFT_AUTH_OUTBOX: outbox, GOOGLE_CLIENT_ID: CLIENT, STYLELIFT_GOOGLE_JWKS_URL: `http://127.0.0.1:${keySrv.address().port}/certs`, STYLELIFT_ADMIN_KEY: ADMIN },
});
const base = `http://127.0.0.1:${port}`;
const done = (c) => { server.kill(); keySrv.close(); process.exit(c); };
setTimeout(() => { console.log("timeout"); done(2); }, 60000);
for (let i = 0; i < 80; i++) { try { await fetch(base + "/healthz"); break; } catch { await sleep(150); } }
const call = async (path, { method = "GET", body, key } = {}) => {
  const r = await fetch(base + path, { method, headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  let json = null;
  try { json = await r.json(); } catch {}
  return { status: r.status, json };
};
const lastCode = (email) => {
  if (!existsSync(outbox)) return "";
  const lines = readFileSync(outbox, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((m) => m.to === email);
  return lines.at(-1)?.code || "";
};

console.log("Email code");
let r = await call("/api/auth/config");
ok(r.json?.email === true && r.json?.google === CLIENT, "the server says email and Google sign-in are on");
const anon = (await call("/api/account", { method: "POST", body: {} })).json.token;
const anonId = anon.split(".")[0];
r = await call("/api/auth/start", { method: "POST", body: { email: "not an email" } });
ok(r.status === 400, "a bad email is refused");
r = await call("/api/auth/start", { method: "POST", body: { email: "Maya@Example.com " } });
const code = lastCode("maya@example.com");
ok(r.status === 200 && /^\d{6}$/.test(code), "a 6-digit code goes to the email (lower case, trimmed)");
r = await call("/api/auth/verify", { method: "POST", body: { email: "maya@example.com", code: code === "000000" ? "111111" : "000000" }, key: anon });
ok(r.status === 400 && r.json?.code === "wrong", "a wrong code is refused");
r = await call("/api/auth/verify", { method: "POST", body: { email: "maya@example.com", code }, key: anon });
const tokenB = r.json?.token;
ok(r.status === 200 && r.json.account.id === anonId && r.json.email === "maya@example.com", "the right code signs in, and keeps this browser's account");
r = await call("/api/auth/verify", { method: "POST", body: { email: "maya@example.com", code } });
ok(r.status === 400 && r.json?.code === "expired", "a code works once");
r = await call("/api/account", { key: tokenB });
ok(r.status === 200 && r.json.email === "maya@example.com" && r.json.id === anonId, "the new token opens the account, with its email");
ok((await call("/api/account", { key: anon })).status === 200, "this browser's first token still works");

console.log("Another device");
await call("/api/auth/start", { method: "POST", body: { email: "maya@example.com" } });
r = await call("/api/auth/verify", { method: "POST", body: { email: "maya@example.com", code: lastCode("maya@example.com") } });
const tokenC = r.json?.token;
ok(r.status === 200 && r.json.account.id === anonId && tokenC !== tokenB, "signing in elsewhere reaches the same account, with a token of its own");
await call("/api/auth/start", { method: "POST", body: { email: "maya@example.com" } });
const right = lastCode("maya@example.com");
const wrong = right === "999999" ? "888888" : "999999";
for (let i = 0; i < 5; i++) r = await call("/api/auth/verify", { method: "POST", body: { email: "maya@example.com", code: wrong } });
r = await call("/api/auth/verify", { method: "POST", body: { email: "maya@example.com", code: right } });
ok((r.status === 429 || r.status === 400) && r.json?.code === "expired", `after five wrong codes, even the right one is refused (${r.status} ${r.json?.code})`);

console.log("Google");
r = await call("/api/auth/google", { method: "POST", body: { credential: idToken(claims()), nonce: "n-1" } });
const tokenG = r.json?.token;
ok(r.status === 200 && r.json.email === "ada@example.com" && r.json.account.id !== anonId, "a Google ID token signs in (a new account for a new email)");
r = await call("/api/auth/google", { method: "POST", body: { credential: idToken(claims(), other.privateKey), nonce: "n-1" } });
ok(r.status === 401, "a token signed by someone else is refused");
r = await call("/api/auth/google", { method: "POST", body: { credential: idToken(claims({ aud: "another-app" })), nonce: "n-1" } });
ok(r.status === 401, "a token made for another app is refused");
r = await call("/api/auth/google", { method: "POST", body: { credential: idToken(claims({ exp: t - 10 })), nonce: "n-1" } });
ok(r.status === 401, "an expired token is refused");
r = await call("/api/auth/google", { method: "POST", body: { credential: idToken(claims()), nonce: "another" } });
ok(r.status === 401, "a token for another sign-in attempt (nonce) is refused");
r = await call("/api/auth/google", { method: "POST", body: { credential: idToken(claims({ email: "maya@example.com" })), nonce: "n-1" } });
ok(r.status === 200 && r.json.account.id === anonId, "Google with the same email reaches the same account");

console.log("Sign out");
r = await call("/api/auth/signout", { method: "POST", body: {}, key: tokenC });
ok(r.status === 200 && (await call("/api/account", { key: tokenC })).status === 401, "signing out ends that token");
ok((await call("/api/account", { key: tokenB })).status === 200, "the other devices stay signed in");

console.log("Admin");
r = await call(`/api/admin/users?q=maya`, { key: ADMIN });
const u = r.json?.users?.[0];
ok(r.status === 200 && u?.id === anonId && u.signInEmail === "maya@example.com" && u.devices >= 3, `the admin finds the account by its email (${u?.devices} devices)`);
r = await call(`/api/admin/users/${anonId}`, { key: ADMIN });
ok(r.status === 200 && Array.isArray(r.json.payments) && Array.isArray(r.json.log), "the account's detail: payments and history");
await call(`/api/admin/users/${anonId}/plan`, { method: "POST", body: { plan: "pro" }, key: ADMIN });
r = await call(`/api/admin/users/${anonId}/credits`, { method: "POST", body: { action: "reset" }, key: ADMIN });
ok(r.status === 200 && r.json.plan === "pro" && r.json.planSource === "manual" && r.json.billing.status === "manual" && r.json.log.length === 2, "a plan given by hand shows as manual; credits reset; both logged");
r = await call(`/api/admin/users/${anonId}/cancel`, { method: "POST", body: {}, key: ADMIN });
ok(r.status === 503 && r.json?.code === "billing_off", "without Paystack, billing actions say so");
r = await call("/api/admin/summary", { key: ADMIN });
ok(r.status === 200 && r.json.signedIn === 2 && r.json.pro === 1, `totals: ${r.json?.all} accounts, ${r.json?.signedIn} signed in, ${r.json?.pro} Pro`);
ok((await call("/healthz")).status === 200, "the server is still up");

console.log(failed ? `${failed} failed` : "all passed");
done(failed ? 1 : 0);
