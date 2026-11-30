#!/usr/bin/env node
// StyleLift's website (draft): the landing page, and its live demo — a pasted URL captured by StyleLift's engine in a
// hosted browser (Browserless), previewed and downloadable, no install needed (phones too). The Browserless token stays
// here on the server (environment or the git-ignored .env.local) and never reaches a visitor's browser.
//   node web/server.mjs [--port 8787]
// Safe to put online only behind HTTPS; it limits each visitor and runs one capture at a time.
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { basename, dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { captureRemote, settings } from "./browserless.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const PORT = Number(args[args.indexOf("--port") + 1] || process.env.PORT || 8787);
const PER_HOUR = Number(process.env.STYLELIFT_DEMO_PER_HOUR || 5); // captures per visitor per hour
const KEEP_MS = 60 * 60000; // results kept an hour

const jobs = new Map(); // id → { state, message, url, ip, result?, error?, at }
let queue = Promise.resolve();
const recent = new Map(); // ip → [times]

// A public address only: the demo must not be turned on the server's own network
async function publicUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { return { error: "That isn't a web address." }; }
  if (!/^https?:$/.test(u.protocol)) return { error: "Only http:// and https:// pages." };
  if (u.username || u.password) return { error: "Addresses with a login in them aren't accepted." };
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (/^(localhost|.*\.local|.*\.internal|.*\.test)$/i.test(host)) return { error: "Only public pages." };
  let addrs = [];
  try { addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }); } catch { return { error: "That site couldn't be found." }; }
  const priv = (a) => /^(10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(a) || /^(::1|fc|fd|fe80)/i.test(a);
  if (!addrs.length || addrs.some((a) => priv(a.address))) return { error: "Only public pages." };
  return { url: u.href };
}

function allowed(ip) {
  const now = Date.now();
  const t = (recent.get(ip) || []).filter((x) => now - x < 3600000);
  recent.set(ip, t);
  if (t.length >= PER_HOUR) return false;
  t.push(now);
  return true;
}

function send(res, code, body, type = "application/json; charset=utf-8", extra = {}) {
  res.writeHead(code, { "content-type": type, "x-content-type-options": "nosniff", ...extra });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readBody(req, max = 4096) {
  return new Promise((res, rej) => {
    let b = "";
    req.on("data", (c) => { b += c; if (b.length > max) { rej(new Error("too large")); req.destroy(); } });
    req.on("end", () => res(b));
    req.on("error", rej);
  });
}

setInterval(() => { const now = Date.now(); for (const [id, j] of jobs) if (now - j.at > KEEP_MS) jobs.delete(id); }, 60000).unref();

const server = createServer(async (req, res) => {
  const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
  const path = new URL(req.url || "/", "http://x").pathname;
  try {
    if (req.method === "GET" && (path === "/" || path === "/index.html")) return send(res, 200, readFileSync(join(here, "site", "index.html")), "text/html; charset=utf-8");
    // the page's own files (the demo film, its poster, the mark): one folder, no sub-paths; ranges for video (Safari)
    const am = /^\/assets\/([\w.-]+)$/.exec(path);
    if (req.method === "GET" && am) {
      const f = join(here, "site", "assets", basename(am[1]));
      const TYPES = { ".mp4": "video/mp4", ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml", ".webp": "image/webp" };
      if (!existsSync(f) || !TYPES[extname(f)]) return send(res, 404, "Not found.", "text/plain; charset=utf-8");
      const size = statSync(f).size, data = readFileSync(f), cache = { "cache-control": "public, max-age=86400", "accept-ranges": "bytes" };
      const rg = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ""));
      if (rg) {
        const a = rg[1] ? Number(rg[1]) : Math.max(0, size - Number(rg[2])), b = rg[1] && rg[2] ? Math.min(Number(rg[2]), size - 1) : size - 1;
        if (a > b || a >= size) return send(res, 416, "", "text/plain", { "content-range": `bytes */${size}` });
        return send(res, 206, data.subarray(a, b + 1), TYPES[extname(f)], { ...cache, "content-range": `bytes ${a}-${b}/${size}` });
      }
      return send(res, 200, data, TYPES[extname(f)], cache);
    }
    if (req.method === "POST" && path === "/api/capture") {
      if (!settings().token) return send(res, 503, { error: "The live demo isn't set up on this server." });
      let body = {};
      try { body = JSON.parse(await readBody(req)); } catch { return send(res, 400, { error: "Bad request." }); }
      const kind = body.kind === "figma" ? "figma" : "html";
      const check = await publicUrl(String(body.url || "").trim());
      if (check.error) return send(res, 400, { error: check.error });
      if (!allowed(ip)) return send(res, 429, { error: `That's ${PER_HOUR} tries this hour — install the extension for unlimited captures.` });
      const id = randomUUID();
      const job = { state: "waiting", message: "Waiting for a free browser…", url: check.url, kind, ip, at: Date.now() };
      jobs.set(id, job);
      queue = queue.then(async () => {
        job.state = "running";
        try {
          const r = await captureRemote(check.url, { kind, say: (t) => { job.message = t; } });
          job.result = r;
          job.state = "done";
          job.message = kind === "figma" ? `Measured as ${r.snapshot.stats.nodes} Figma layers in ${r.seconds} s.` : `Captured in ${r.seconds} s.`;
        } catch (e) {
          job.state = "failed";
          job.error = e instanceof Error ? e.message : String(e);
        }
      });
      return send(res, 202, { id });
    }
    let m = /^\/api\/job\/([\w-]{36})$/.exec(path);
    if (req.method === "GET" && m) {
      const j = jobs.get(m[1]);
      if (!j) return send(res, 404, { error: "Not found (results are kept for an hour)." });
      const out = { state: j.state, message: j.message, error: j.error };
      if (j.state === "done" && j.kind === "html") out.stats = { images: j.result.stats.images, reveals: j.result.stats.scrollReveals || 0, scroll: j.result.stats.scrollLinked || 0, motions: j.result.stats.gsapMotion || 0, kb: Math.round(j.result.html.length / 1024), title: j.result.title };
      if (j.state === "done" && j.kind === "figma") out.stats = j.result.snapshot.stats;
      return send(res, 200, out);
    }
    m = /^\/(preview|download)\/([\w-]{36})$/.exec(path);
    if (req.method === "GET" && m) {
      const j = jobs.get(m[2]);
      if (!j || j.state !== "done") return send(res, 404, "Not found.", "text/plain; charset=utf-8");
      const host = new URL(j.url).hostname.replace(/^www\./, "");
      if (j.kind === "figma") return send(res, 200, JSON.stringify(j.result.snapshot), "application/json; charset=utf-8", { "content-disposition": `attachment; filename="${host}.figma.json"` });
      // the copy is shown sandboxed: no scripts, its own origin
      const headers = m[1] === "download" ? { "content-disposition": `attachment; filename="${host}.html"` } : { "content-security-policy": "sandbox allow-popups; script-src 'none'" };
      return send(res, 200, j.result.html, "text/html; charset=utf-8", headers);
    }
    return send(res, 404, "Not found.", "text/plain; charset=utf-8");
  } catch (e) {
    return send(res, 500, { error: "Something went wrong." });
  }
});
server.listen(PORT, () => console.error(`StyleLift site on http://localhost:${PORT} (live demo ${settings().token ? "on" : "off — no Browserless token"})`));
