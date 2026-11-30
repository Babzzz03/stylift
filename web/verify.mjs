// The website draft, end to end: the server started, its landing page, the guards (private / local addresses, other
// schemes), the token never served, and one live capture through the demo (uses one Browserless session).
//   node web/verify.mjs [--no-live]
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { settings } from "./browserless.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, failed = 0;
const ok = (c, m) => { if (c) passed++; else failed++; console.log(`  ${c ? "✓" : "✗"} ${m}`); };
const port = 8790 + Math.floor(Math.random() * 100);
const srv = spawn(process.execPath, [join(here, "server.mjs"), "--port", String(port)], { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, STYLELIFT_DEMO_PER_HOUR: "3" } });
const base = `http://127.0.0.1:${port}`;
try {
  for (let i = 0; i < 50; i++) { try { await fetch(base + "/"); break; } catch { await sleep(200); } }
  const home = await (await fetch(base + "/")).text();
  ok(/Try it free/.test(home) && /only pages you own or have permission/i.test(home), "the landing page is served, with the demo and the responsible-use note");
  const token = settings().token;
  ok(!token || !home.includes(token), "the Browserless token is not in the page");
  const post = (url) => fetch(base + "/api/capture", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url }) });
  const local = await post("http://localhost:3000/admin"), priv = await post("http://192.168.1.1/"), js = await post("javascript:alert(1)"), loop = await post("http://127.0.0.1:" + port + "/");
  ok([local, priv, js, loop].every((r) => r.status === 400), `local, private and non-web addresses are refused (${[local, priv, js, loop].map((r) => r.status).join(", ")})`);
  if (!process.argv.includes("--no-live") && token) {
    const r = await post("https://luxevaro.framer.website/");
    const { id } = await r.json();
    let s = null;
    for (let i = 0; i < 120; i++) { await sleep(2000); s = await (await fetch(`${base}/api/job/${id}`)).json(); if (s.state === "done" || s.state === "failed") break; }
    ok(r.status === 202 && s?.state === "done" && s.stats?.images > 0, `a public page is captured in the cloud browser (${s?.message || s?.error})`);
    const pv = await fetch(`${base}/preview/${id}`);
    const pvHtml = await pv.text();
    ok(/sandbox/.test(pv.headers.get("content-security-policy") || "") && /<html/i.test(pvHtml) && !/<script(?![^>]*type="(application\/ld\+json|framer\/appear)")/i.test(pvHtml.replace(/<script[^>]*data-sl-[^>]*>[\s\S]*?<\/script>/gi, "")), "its preview is the copy, served sandboxed without the site's scripts");
    const dl = await fetch(`${base}/download/${id}`);
    ok(/attachment; filename="luxevaro\.framer\.website\.html"/.test(dl.headers.get("content-disposition") || ""), "…and downloads as an HTML file");
  } else console.log("  (live capture skipped)");
} catch (e) {
  failed++;
  console.log("  ✗ ERROR", e instanceof Error ? e.message : e);
} finally {
  srv.kill();
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
