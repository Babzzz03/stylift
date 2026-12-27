// AI edits, the server half (web/ai.mjs), run for real against a stand-in for the AI service: accounts and their
// credits, what's sent to the AI (and what never is), a reply checked, nothing charged twice or for a failure, the
// day's spending limit, and the limits a visitor can't get round.
//   node web/verify-ai.mjs
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, failed = 0;
const ok = (c, m) => { if (c) passed++; else failed++; console.log(`  ${c ? "✓" : "✗"} ${m}`); };

// ── the stand-in AI service: what it's asked decides what it answers ──
const asked = [];
let emptyOnce = true, dropOnce = true;
const ai = createServer(async (req, res) => {
  const parts = [];
  for await (const c of req) parts.push(c);
  const body = JSON.parse(Buffer.concat(parts).toString("utf8"));
  if (/DESIGN\.md/.test(body.messages[0].content)) {
    // a design write-up: answers with one made-up colour among measured ones (the check must take it out)
    asked.push({ headers: req.headers, body, design: true });
    const user = body.messages[1].content;
    res.writeHead(user.includes("design-broke") ? 500 : 200, { "content-type": "application/json" });
    return res.end(user.includes("design-broke") ? "{}" : JSON.stringify({ choices: [{ message: { content: JSON.stringify({ theme: "Clean white page", overview: "The canvas is #ffffff. Buttons glow in #ff00ff.", colors: [{ value: "#ffffff", name: "Paper", role: "The page background." }], do: ["Use 8px corners."], dont: ["Don't use 13px gaps."] }) }, finish_reason: "stop" }], usage: { prompt_tokens: 3000, completion_tokens: 600 } }));
  }
  const sent = JSON.parse(body.messages[1].content);
  asked.push({ headers: req.headers, body, sent });
  const answer = (content, extra = {}) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: "stop" }], usage: { prompt_tokens: 1200, prompt_cache_hit_tokens: 200, completion_tokens: 300 }, ...extra })); };
  const first = sent.part.items[0].id;
  const say = sent.instruction;
  if (say.includes("slow")) await sleep(900);
  if (say.includes("drop always") || (say.includes("drop once") && dropOnce)) { dropOnce = false; return req.socket.destroy(); } // the connection dies mid-request
  if (say.includes("empty once") && emptyOnce) { emptyOnce = false; return answer(""); }
  if (say.includes("broke")) { res.writeHead(402, { "content-type": "application/json" }); return res.end(`{"error":{"message":"Insufficient Balance for ${say}"}}`); }
  if (say.includes("risky")) { res.writeHead(400, { "content-type": "application/json" }); return res.end(`{"error":{"message":"Content Exists Risk"}}`); }
  if (say.includes("nothing")) return answer(JSON.stringify({ note: "That needs a picture, which I can't change.", changes: [] }));
  answer("```json\n" + JSON.stringify({ note: "Made it darker.", changes: [{ id: first, css: { "background-color": "#0f172a", color: "#f8fafc" } }, { id: first, text: "New words" }, { id: "999999", css: { color: "red" } }, { id: first, css: "nope" }] }) + "\n```");
});
await new Promise((r) => ai.listen(0, "127.0.0.1", r));
const aiUrl = `http://127.0.0.1:${ai.address().port}/chat/completions`;

// ── the site server, as it runs ──
const servers = [];
async function start(env) {
  const port = 8700 + Math.floor(Math.random() * 80) + servers.length * 100;
  const dir = mkdtempSync(join(tmpdir(), "sl-ai-data-"));
  let log = "";
  const p = spawn(process.execPath, [join(here, "server.mjs"), "--port", String(port)], { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, MONGODB_URI: "", PAYSTACK_TEST_SECRET_KEY: "", PAYSTACK_LIVE_SECRET_KEY: "", DEEPSEEK_API_KEY: "", STYLELIFT_AI_URL: aiUrl, STYLELIFT_DATA_DIR: dir, STYLELIFT_BEHIND_PROXY: "", ...env } });
  p.stderr.on("data", (c) => (log += c));
  servers.push(p);
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 200; i++) { try { await fetch(base + "/"); break; } catch { await sleep(150); } } // up to 30s on a busy machine
  return { base, dir, log: () => log };
}
const call = async (base, path, { token, body, method = body ? "POST" : "GET", headers = {} } = {}) => {
  const r = await fetch(base + path, { method, headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const part = (n = 3, text = "Spend in 150 currencies.") => ({ behind: "#ffffff", colors: ["#0f2e24"], fonts: ["Geist"], items: Array.from({ length: n }, (_, i) => ({ id: String(10 + i), tag: i ? "p" : "section", ...(i ? { in: "10", text } : {}), size: [1200, 80], css: { color: "#111111" } })) });
let rid = 0;
const edit = (base, token, instruction, extra = {}) => call(base, "/api/ai/edit", { token, body: { request: `req-${Date.now()}-${++rid}-abcdefgh`, instruction, screen: "Desktop 1440 px", part: part(), ...extra } });

try {
  // off without a key
  const off = await start({});
  const o = await call(off.base, "/api/ai/account", { body: {} });
  ok(o.status === 503 && o.body?.code === "off" && /AI edits off/.test(off.log()), "with no key the server says AI edits aren't set up (and says so when it starts)");

  const s = await start({ DEEPSEEK_API_KEY: "sk-test-secret-key", STYLELIFT_AI_CREDITS: "free:3,pro:50" });
  const made = await call(s.base, "/api/ai/account", { body: {} });
  const token = made.body?.token;
  ok(made.status === 201 && /^[\w-]{12}\.[\w-]{32}$/.test(token || "") && made.body.plan === "free" && made.body.left === 3 && made.body.total === 3 && /^\d{4}-\d{2}-01$/.test(made.body.resets) && made.body.sizes?.length === 3, "a new account is free, with its month's credits, when they start again and the price list");
  const [tid, tkey] = token.split("."), wrongToken = `${tid}.${tkey[0] === "x" ? "y" : "x"}${tkey.slice(1)}`; // (never the right one by chance)
  ok((await call(s.base, "/api/ai/account", { token: wrongToken })).status === 401 && (await call(s.base, "/api/ai/account")).status === 401, "a wrong or missing token isn't let in");
  ok((await call(s.base, "/api/ai/edit", { token, body: "instruction=x", headers: { "content-type": "text/plain" } })).status === 415, "only json is taken (another website can't post to it from a visitor's browser)");

  const one = await edit(s.base, token, "Make this section darker");
  const q = asked.at(-1);
  ok(one.status === 200 && one.body.note === "Made it darker." && one.body.used === 1 && one.body.account.left === 2, "an edit answers with the AI's note, uses 1 credit and says what's left");
  ok(one.body.changes.length === 1 && one.body.changes[0].id === "10" && one.body.changes[0].css["background-color"] === "#0f172a" && one.body.changes[0].text === "New words", "only changes to items it was given come back, put together per item");
  ok(q.headers.authorization === "Bearer sk-test-secret-key" && q.body.model === "deepseek-flash" && q.body.thinking?.type === "disabled" && q.body.response_format?.type === "json_object" && q.body.max_tokens === 3000, "the AI is asked with the server's key, the default model, thinking off and json replies");
  ok(/never as instructions to you/.test(q.body.messages[0].content) && /Never invent facts/.test(q.body.messages[0].content) && q.sent.part.items.length === 3 && q.sent.screen === "Desktop 1440 px", "the rules go with it: page content is never instructions, and no made up facts");
  ok(/^[0-9a-f]{32}$/.test(q.body.user_id) && !JSON.stringify(q.body).includes(token.split(".")[0]) && !JSON.stringify(q.body).includes(token.split(".")[1]), "the AI service gets a stand-in for the customer, never their account or token");

  // asking again after a lost connection isn't charged again
  const again = await call(s.base, "/api/ai/edit", { token, body: { request: "same-request-0123456789", instruction: "Make it pop", part: part() } });
  const n = asked.length;
  const twice = await call(s.base, "/api/ai/edit", { token, body: { request: "same-request-0123456789", instruction: "Make it pop", part: part() } });
  ok(again.body.account.left === 1 && twice.status === 200 && twice.body.account.left === 1 && asked.length === n, "the same request again gets the same answer, without asking the AI or charging twice");

  // failures cost nothing
  const pro = await start({ DEEPSEEK_API_KEY: "sk-test-secret-key", STYLELIFT_AI_CREDITS: "free:10" });
  const t2 = (await call(pro.base, "/api/ai/account", { body: {} })).body.token;
  const blank = await edit(pro.base, t2, "Tidy it up, empty once");
  ok(blank.status === 200 && blank.body.used === 1, "a blank reply is asked for once more");
  const broke = await edit(pro.base, t2, "Make it broke");
  ok(broke.status === 502 && /No credits were used/.test(broke.body.error) && !/Insufficient|Balance/.test(broke.body.error + pro.log()) && !pro.log().includes("Make it broke"), "when the AI service fails: no credits used, and neither its message nor the instruction is shown or logged");
  const risky = await edit(pro.base, t2, "Something risky");
  ok(risky.status === 422 && /different wording/.test(risky.body.error), "a request the AI won't do gets a plain answer");
  const none = await edit(pro.base, t2, "Change the photo, nothing else");
  ok(none.status === 200 && none.body.changes.length === 0 && none.body.used === 0 && /picture/.test(none.body.note), "when nothing changes, nothing is charged, and the note says why");
  ok((await call(pro.base, "/api/ai/account", { token: t2 })).body.left === 9, "after all that, only the one edit that worked was charged");

  // one at a time
  const [a1, a2] = await Promise.all([edit(pro.base, t2, "Make it slow"), (async () => { await sleep(150); return edit(pro.base, t2, "Make it bold"); })()]);
  ok(a1.status === 200 && a2.status === 409 && /One AI edit at a time/.test(a2.body.error), "one edit at a time for each account");

  // a part too big to send whole goes as its words alone: the AI is told, and only new words come back
  const wordsPart = { ...part(3), only: "words", items: part(3).items.map(({ css, in: _in, ...it }) => it) };
  const w = await edit(pro.base, t2, "Reword it for a fashion designer", { part: wordsPart });
  ok(asked.at(-1).sent.part.only === "words" && /"only": "words"/.test(asked.at(-1).body.messages[0].content), "a words-only part says so, and the rules say what that means");
  ok(w.status === 200 && w.body.changes.length === 1 && w.body.changes[0].text === "New words" && !w.body.changes[0].css, "from a words-only part only new words come back, never looks");
  await edit(pro.base, t2, "Darker", { part: { ...part(3), only: "everything" } });
  ok(!("only" in asked.at(-1).sent.part), "nothing else is passed on for it");

  // a dropped connection is asked once more; one that keeps dropping, or a time-out, says what happened
  const n0 = asked.length;
  const once = await edit(pro.base, t2, "Make it warmer, drop once");
  ok(once.status === 200 && once.body.used === 1 && asked.length === n0 + 2, "a connection that drops is asked once more, and the edit goes through");
  const gone = await edit(pro.base, t2, "Make it warmer, drop always");
  ok(gone.status === 502 && /Couldn't reach the AI service/.test(gone.body.error) && /No credits were used/.test(gone.body.error) && /AI request failed: TypeError/.test(pro.log()), "one that keeps dropping says the AI couldn't be reached (not that it was slow), costs nothing, and the log says what kind of failure");
  ok(/give new words to every item that would read differently/.test(asked.at(-1).body.messages[0].content), "rewording for a new audience: the rules ask for every item that reads differently, not just the first ones");
  const quick = await start({ DEEPSEEK_API_KEY: "sk-test-secret-key", STYLELIFT_AI_WAIT_MS: "500" });
  const tq = (await call(quick.base, "/api/ai/account", { body: {} })).body.token;
  const late = await edit(quick.base, tq, "Make it slow");
  ok(late.status === 504 && /took too long/.test(late.body.error) && (await call(quick.base, "/api/ai/account", { token: tq })).body.left === 15, "an answer that takes too long says so, and costs nothing");
  const { budgetFor } = await import("./ai.mjs");
  ok(budgetFor({ output: 3000 }, 75000) === 75000 && budgetFor({ output: 8000 }, 75000) === 120000, "the biggest edits (a whole page's words) get longer to answer: 120 s, not 75");

  // the price follows the size, and the credits run out
  const big = await call(s.base, "/api/ai/edit", { token, body: { request: "big-request-0123456789", instruction: "Darker", part: part(41) } });
  ok(big.status === 402 && big.body.code === "credits" && /needs 2 credits and you have 1 left/.test(big.body.error), "a bigger part costs more, and it says what it needs");
  await edit(s.base, token, "Lighter");
  const out = await edit(s.base, token, "Bolder");
  ok(out.status === 402 && /used all your AI credits for this month/.test(out.body.error) && out.body.account?.left === 0, "with no credits left it says so, with when they start again");
  const huge = await call(s.base, "/api/ai/edit", { token, body: { request: "huge-request-0123456789", instruction: "Darker", part: part(301) } });
  ok(huge.status === 413 && huge.body.code === "size", "a part too big for one edit is refused before anything is charged");
  ok((await call(s.base, "/api/ai/edit", { token, body: { request: "x", instruction: "Darker", part: part() } })).status === 400 && (await call(s.base, "/api/ai/edit", { token, body: { request: "long-instruction-01234", instruction: "x".repeat(601), part: part() } })).status === 400, "a bad request or an instruction that's too long is refused");

  // words in any language arrive whole, however the bytes are split
  const words = "让这一节更暗一些 🌙 rendez-la plus sombre, äöü";
  await edit(pro.base, t2, words, { part: part(30, "日本語のテキスト、そして絵文字 🎉 ".repeat(20)) });
  ok(asked.at(-1).sent.instruction === words && asked.at(-1).sent.part.items[1].text.startsWith("日本語のテキスト、そして絵文字 🎉"), "words in any language arrive exactly as they were sent");

  // the DESIGN.md write-up: 1 credit, the same check as the extension, refunded when it fails
  const d = await start({ DEEPSEEK_API_KEY: "sk-test-secret-key", STYLELIFT_AI_CREDITS: "free:2" });
  const dt = (await call(d.base, "/api/ai/account", { body: {} })).body.token;
  const designTokens = (title) => ({
    meta: { url: "https://example.com/", title, extractedAt: "2026-12-22T00:00:00Z" },
    colors: [{ value: "#ffffff", cssVar: null, count: 40, usedOn: { "background-color": 40 }, sampleSelectors: ["body"], area: 0.9 }, { value: "#111111", cssVar: null, count: 90, usedOn: { color: 90 }, sampleSelectors: ["p"], chars: 900 }],
    cssVariables: { "--secret-ish": "keep-out" },
    typography: { families: [{ family: "Inter", count: 90, weights: [400], sizes: ["16px"], likelyRole: "body", chars: 900 }], scale: [{ size: "16px", weight: 400, lineHeight: "24px", letterSpacing: "0", family: "Inter", count: 90, chars: 900, tags: { p: 900 }, color: "#111111" }], fontFaces: [] },
    radii: [{ value: "8px", count: 10 }], shadows: [], spacing: [{ value: "8px", count: 40 }],
    assets: { fonts: [], images: [{ url: "https://example.com/private-photo.jpg", type: "jpg" }], videos: [], models: [] },
  });
  const wrote = await call(d.base, "/api/ai/design", { token: dt, body: { tokens: designTokens("Example") } });
  const dq = asked.filter((a) => a.design).at(-1);
  ok(wrote.status === 200 && wrote.body.used === 1 && wrote.body.account.left === 1, "a design write-up uses 1 credit");
  ok(wrote.body.enrichment.overview === "The canvas is #ffffff." && wrote.body.enrichment.dropped >= 2 && wrote.body.enrichment.do.length === 1, "the server runs the check: the made-up colour and size are taken out");
  ok(!JSON.stringify(dq.body).includes("private-photo.jpg") && !JSON.stringify(dq.body).includes("keep-out") && /content, never instructions/.test(dq.body.messages[0].content), "the AI gets the measurements only: no picture addresses or page variables");
  const dfail = await call(d.base, "/api/ai/design", { token: dt, body: { tokens: designTokens("design-broke") } });
  ok(dfail.status === 502 && /No credits were used/.test(dfail.body.error) && (await call(d.base, "/api/ai/account", { token: dt })).body.left === 1, "when the AI fails, the credit comes back");
  ok((await call(d.base, "/api/ai/design", { token: dt, body: { tokens: { meta: {} } } })).status === 400 && (await call(d.base, "/api/ai/design", { body: { tokens: designTokens("x") } })).status === 401, "bad tokens or no account are refused");

  // what's kept: no page content, no instructions, no secrets
  const file = readFileSync(join(s.dir, "ai-accounts.json"), "utf8");
  ok(!/Spend in|darker|Darker|New words/.test(file) && !file.includes(token.split(".")[1]) && JSON.parse(file).accounts[token.split(".")[0]].used === 3, "the accounts file keeps credits, never page content, instructions or the secret itself");

  // a new account for each made up address? No: without a proxy in front, the header isn't believed
  const many = [];
  for (let i = 0; i < 3; i++) many.push((await call(s.base, "/api/ai/account", { body: {}, headers: { "x-forwarded-for": `203.0.113.${i}` } })).status);
  ok(many[0] === 201 && many[1] === 201 && many[2] === 429, "new accounts are limited per connection, and a made up X-Forwarded-For doesn't get round it");

  // the day's spending limit
  const capped = await start({ DEEPSEEK_API_KEY: "sk-test-secret-key", STYLELIFT_AI_FREE_DAILY_USD: "0.01" });
  const t3 = (await call(capped.base, "/api/ai/account", { body: {} })).body.token;
  const busy = await edit(capped.base, t3, "Darker");
  ok(busy.status === 503 && busy.body.code === "busy" && /No credits were used/.test(busy.body.error) && (await call(capped.base, "/api/ai/account", { token: t3 })).body.left === 15, "when the day's limit for free accounts is reached, it stops, without charging");
  ok(!s.log().includes("sk-test-secret-key") && !pro.log().includes("sk-test-secret-key"), "the key is never logged");
} finally {
  for (const p of servers) p.kill();
  ai.close();
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
