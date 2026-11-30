// StyleLift's MCP server with the hosted backend (STYLELIFT_BACKEND=browserless: the engine in a Browserless browser,
// no Chrome for Testing): design system, one page as HTML, Figma layers — and the formats that need the extension
// refused with a clear message. Uses a public page (a hosted browser can't reach this computer) and 3 sessions.
//   node verify-hosted.mjs
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { settings as hosted } from "../web/browserless.mjs";

const here = dirname(fileURLToPath(import.meta.url));
let passed = 0, failed = 0;
const ok = (c, m) => { if (c) passed++; else failed++; console.log(`  ${c ? "✓" : "✗"} ${m}`); };
const url = process.argv[2] || "https://luxevaro.framer.website/";
const out = mkdtempSync(join(tmpdir(), "sl-mcp-hosted-"));
const client = new Client({ name: "stylelift-verify-hosted", version: "1.0.0" });
const transport = new StdioClientTransport({ command: process.execPath, args: [join(here, "server.mjs")], env: { ...process.env, STYLELIFT_OUT: out, STYLELIFT_BACKEND: "browserless" }, stderr: "inherit" });
const fileOf = (r) => (/File: (.+)/.exec(r.content?.[0]?.text || "") || [])[1];
try {
  await client.connect(transport);
  const setup = (await client.callTool({ name: "stylelift_setup_check", arguments: {} })).content[0].text;
  const token = hosted().token;
  ok(/Backend: browserless/.test(setup) && /token set/.test(setup) && !!token && !setup.includes(token.slice(0, 8)), "setup check: the hosted backend, its token set (and not shown)");
  const md = await client.callTool({ name: "stylelift_design_system", arguments: { url, as: "design-md" } }, undefined, { timeout: 600000 });
  const mdText = md.content?.[0]?.text || "";
  ok(!md.isError && /Design Reference/.test(mdText) && /#[0-9a-f]{6}/i.test(mdText), `design_system in the hosted browser returns a DESIGN.md (${mdText.length} chars)`);
  const ex = await client.callTool({ name: "stylelift_export_page", arguments: { url, format: "html" } }, undefined, { timeout: 600000 });
  const f = fileOf(ex);
  ok(!ex.isError && !!f && existsSync(f) && /<html/i.test(readFileSync(f, "utf8")), `export_page html in the hosted browser: one HTML page (${f ? (readFileSync(f).length / 1024).toFixed(0) + " KB" : ex.content?.[0]?.text})`);
  const fg = await client.callTool({ name: "stylelift_export_page", arguments: { url, format: "figma" } }, undefined, { timeout: 600000 });
  const ff = fileOf(fg);
  let snap = null; try { snap = JSON.parse(readFileSync(ff, "utf8")); } catch {}
  ok(!fg.isError && snap?.stats?.nodes > 50, `export_page figma in the hosted browser: figma.json (${snap?.stats?.nodes || 0} layers)`);
  const re = await client.callTool({ name: "stylelift_export_page", arguments: { url, format: "react" } }, undefined, { timeout: 600000 });
  const si = await client.callTool({ name: "stylelift_export_site", arguments: { url, format: "html-site", pages: 2 } }, undefined, { timeout: 600000 });
  ok(re.isError && /needs StyleLift's extension/.test(re.content[0].text) && si.isError, "formats that need the extension say so");
} catch (e) {
  failed++;
  console.log("  ✗ ERROR", e instanceof Error ? e.message : e);
} finally {
  await client.close().catch(() => {});
  rmSync(out, { recursive: true, force: true });
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
