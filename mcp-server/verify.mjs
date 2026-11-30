// StyleLift's MCP server, end to end, as an AI assistant uses it: the server started over stdio by an MCP client,
// its tools listed, then a local page's design system read and the page exported as an HTML project.
//   STYLELIFT_DIST=../dist-test node verify.mjs
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
let passed = 0, failed = 0;
const ok = (c, m) => { if (c) passed++; else failed++; console.log(`  ${c ? "✓" : "✗"} ${m}`); };

const page = `<!doctype html><html><head><title>MCP check</title><style>
:root{--brand:#d9480f} body{margin:0;font:18px/1.5 Georgia,serif;color:#1c1c1c;background:#fff8f0}
h1{font:700 56px/1.1 Georgia,serif;color:var(--brand)} .card{border-radius:14px;box-shadow:0 8px 24px rgba(0,0,0,.15);padding:24px;background:#fff;margin:24px}
.btn{display:inline-block;background:#d9480f;color:#fff;border-radius:999px;padding:12px 22px}</style></head><body>
<h1>Hello from the MCP check</h1><div class="card"><p>A card with a shadow.</p><a class="btn" href="#">Get started</a></div>
<div style="height:1200px"></div></body></html>`;
const srv = createServer((q, res) => { res.setHeader("content-type", "text/html"); res.end(page); });
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const url = `http://127.0.0.1:${srv.address().port}/`;
const out = mkdtempSync(join(tmpdir(), "sl-mcp-out-"));

const client = new Client({ name: "stylelift-verify", version: "1.0.0" });
const transport = new StdioClientTransport({ command: process.execPath, args: [join(here, "server.mjs")], env: { ...process.env, STYLELIFT_OUT: out }, stderr: "inherit" });
try {
  await client.connect(transport);
  const tools = (await client.listTools()).tools.map((t) => t.name).sort();
  ok(["stylelift_design_system", "stylelift_export_page", "stylelift_export_site", "stylelift_setup_check"].every((t) => tools.includes(t)), `the server lists its tools (${tools.join(", ")})`);
  const setup = (await client.callTool({ name: "stylelift_setup_check", arguments: {} })).content[0].text;
  ok(!/NOT FOUND/.test(setup), `setup check: Chrome for Testing and the extension are found`);
  const bad = await client.callTool({ name: "stylelift_export_page", arguments: { url: "javascript:alert(1)", format: "html" } }, undefined, { timeout: 600000 }).catch((e) => ({ isError: true, content: [{ text: String(e) }] }));
  ok(!!bad.isError, "an address that isn't http(s) is refused");
  const md = await client.callTool({ name: "stylelift_design_system", arguments: { url, as: "design-md" } }, undefined, { timeout: 600000 });
  const mdText = md.content?.[0]?.text || "";
  ok(!md.isError && /#d9480f/i.test(mdText) && /Georgia/i.test(mdText), `design_system returns the page's DESIGN.md — its brand colour and font (${mdText.length} chars)`);
  const tw = await client.callTool({ name: "stylelift_design_system", arguments: { url, as: "tailwind" } }, undefined, { timeout: 600000 });
  ok(!tw.isError && /@theme|--color/i.test(tw.content?.[0]?.text || ""), "…and as a Tailwind v4 theme");
  const ex = await client.callTool({ name: "stylelift_export_page", arguments: { url, format: "html" } }, undefined, { timeout: 600000 });
  const exText = ex.content?.[0]?.text || "";
  const folder = (/Unpacked to: (.+)/.exec(exText) || [])[1];
  const index = folder && existsSync(join(folder, "index.html")) ? readFileSync(join(folder, "index.html"), "utf8") : "";
  ok(!ex.isError && /Hello from the MCP check/.test(index), `export_page html: a project with the page in index.html (${folder || exText.slice(0, 160)})`);
  const fg = await client.callTool({ name: "stylelift_export_page", arguments: { url, format: "figma" } }, undefined, { timeout: 600000 });
  const fgFolder = (/Unpacked to: (.+)/.exec(fg.content?.[0]?.text || "") || [])[1];
  let snap = null; try { snap = JSON.parse(readFileSync(join(fgFolder, "figma.json"), "utf8")); } catch {}
  ok(!fg.isError && snap?.stats?.texts >= 2 && existsSync(join(fgFolder, "figma-plugin", "manifest.json")), `export_page figma: figma.json with the page as layers (${snap?.stats?.nodes || 0} layers, ${snap?.stats?.texts || 0} texts) and the plugin`);
} catch (e) {
  failed++;
  console.log("  ✗ ERROR", e instanceof Error ? e.message : e);
} finally {
  await client.close().catch(() => {});
  srv.close();
  rmSync(out, { recursive: true, force: true });
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
