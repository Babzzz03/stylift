#!/usr/bin/env node
// StyleLift for AI assistants — an MCP server (stdio). Claude Desktop, Claude Code, Gemini CLI and other MCP clients
// can capture a website the way StyleLift's panel does and get back an editable project: HTML, React, Next.js,
// Elementor, a Figma file, a whole site — or the page's design system as DESIGN.md / Tailwind / CSS variables / tokens.
// The work is done by the StyleLift extension itself (driven in Chrome for Testing, see driver.mjs): the same output
// as its buttons. Only for sites you own or have permission to copy.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { StyleLift, PAGE_FORMATS, SITE_FORMATS, findChrome, findDist } from "./driver.mjs";
import { captureRemote, designRemote, settings as hosted } from "../web/browserless.mjs";
import { PostHog, instrument } from "@posthog/mcp";

// PostHog MCP analytics. A stdio server has nobody watching it boot, so a missing setting only warns on stderr (stdout is
// the protocol channel) and never stops the server. Set both in the `env` block of the MCP client's server config.
for (const name of ["POSTHOG_PROJECT_TOKEN", "POSTHOG_HOST"]) {
  if (!process.env[name]) console.error(`${name} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${name} is configured`);
}
const posthog = new PostHog(process.env.POSTHOG_PROJECT_TOKEN, { host: process.env.POSTHOG_HOST, enableExceptionAutocapture: true });

const sl = new StyleLift();
// Where the work runs: "extension" — StyleLift itself in Chrome for Testing on this computer (every format); or
// "browserless" — StyleLift's engine in a hosted browser (no Chrome for Testing needed: design systems, a page as one
// HTML file, Figma layers as figma.json). STYLELIFT_BACKEND chooses; otherwise the extension when it can run here.
const BACKEND = process.env.STYLELIFT_BACKEND || (findChrome() && findDist() ? "extension" : hosted().token ? "browserless" : "extension");
const HOSTED_FORMATS = ["html", "figma"];
const saveHosted = (u, kind, name, body) => {
  const host = new URL(u).hostname.replace(/^www\./, "");
  const dir = join(sl.outRoot, host, `${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}-${kind}`);
  mkdirSync(dir, { recursive: true });
  const f = join(dir, name);
  writeFileSync(f, body);
  return f;
};
const server = new McpServer({ name: "stylelift", version: "0.1.0" });
instrument(server, posthog); // every tool call is captured as $mcp_tool_call (tools registered below are covered too)

const url = z.string().url().refine((u) => /^https?:\/\//i.test(u), "an http(s) address").describe("The page's address (http or https). Only a site you own or have permission to copy.");
const text = (t) => ({ content: [{ type: "text", text: t }] });
const fail = (e) => ({ isError: true, content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }] });
const summary = (r, what) => {
  const lines = [];
  lines.push(r.ok ? `✓ ${what} done in ${r.seconds} s.` : `✗ ${what} did not finish: ${r.status || "no download"}`);
  if (r.status) lines.push(`StyleLift: ${r.status}`);
  for (const f of r.files) lines.push(`File: ${f}`);
  if (r.folder) {
    lines.push(`Unpacked to: ${r.folder}`);
    lines.push(`${r.entries.length}${r.entries.length >= 400 ? "+" : ""} files, e.g.:`);
    for (const e of r.entries.filter((e) => !/\.(png|jpe?g|webp|avif|gif|woff2?|ttf|otf|mp4|webm|glb)$/i.test(e)).slice(0, 25)) lines.push(`  ${e}`);
  }
  if (r.log) lines.push("", "StyleLift's log:", r.log);
  return lines.join("\n");
};

server.registerTool(
  "stylelift_export_page",
  {
    title: "Export a page as a project",
    description:
      "Capture one web page with StyleLift (its look, pictures, fonts and animations — Framer, Webflow, GSAP sites included, tablet and phone layouts too) " +
      "and export it as an editable project. Formats: html (a static HTML project), react (React + Vite), nextjs (Next.js), elementor (an Elementor template), " +
      "figma (Figma layers + StyleLift's Figma plugin), single-file (one self-contained HTML file), live-mirror (the site's own code, running offline). " +
      "Returns where the files were saved (and unpacked). Takes 1–5 minutes.",
    inputSchema: { url, format: z.enum(Object.keys(PAGE_FORMATS)).default("html").describe("What to export") },
  },
  async ({ url: u, format }) => {
    try {
      if (BACKEND === "browserless") {
        if (!HOSTED_FORMATS.includes(format)) return fail(`With the hosted backend only ${HOSTED_FORMATS.join(" and ")} are available — ${format} needs StyleLift's extension on this computer (Chrome for Testing; see the README).`);
        const r = await captureRemote(u, { kind: format === "figma" ? "figma" : "html" });
        const f = format === "figma" ? saveHosted(u, "figma", "figma.json", JSON.stringify(r.snapshot)) : saveHosted(u, "html", "index.html", r.html);
        const st = format === "figma" ? r.snapshot.stats : r.stats;
        return text([`✓ ${format} of ${u} (hosted browser) in ${r.seconds} s.`, `File: ${f}`, format === "figma" ? `${st.nodes} layers (${st.texts} texts, ${st.images} pictures, ${st.svgs} vectors, ${st.autoLayout} Auto Layout) — open it with StyleLift's Figma plugin.` : `One HTML page: its styles and motion inline, pictures linked from the site (${st.images}).`].join("\n"));
      }
      const r = await sl.exportPage(u, format);
      return { ...text(summary(r, `${format} export of ${u}`)), isError: !r.ok };
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "stylelift_export_site",
  {
    title: "Export a whole site",
    description:
      "Crawl a site from this page (up to `pages` pages on the same site) with StyleLift and export it: html-site (an HTML site project), nextjs-site (a Next.js site) " +
      "or single-file-pages (each page as one self-contained file). Takes several minutes per page.",
    inputSchema: {
      url,
      format: z.enum(Object.keys(SITE_FORMATS)).default("html-site").describe("What to export"),
      pages: z.number().int().min(1).max(50).default(6).describe("How many pages at most"),
    },
  },
  async ({ url: u, format, pages }) => {
    try {
      if (BACKEND === "browserless") return fail("Whole-site exports need StyleLift's extension on this computer (Chrome for Testing; see the README).");
      const r = await sl.exportSite(u, format, pages);
      return { ...text(summary(r, `${format} export of ${u} (${pages} pages at most)`)), isError: !r.ok };
    } catch (e) {
      return fail(e);
    }
  },
);

const TABS = { "design-md": "design", tailwind: "tailwind", "css-variables": "cssvars", "design-tokens": "tokens" };
server.registerTool(
  "stylelift_design_system",
  {
    title: "Read a page's design system",
    description:
      "Measure a web page's design system with StyleLift — colours, type scale and fonts, spacing, radii, shadows, components — and return it as " +
      "design-md (a DESIGN.md reference written for AI coding tools), tailwind (a Tailwind v4 theme), css-variables, or design-tokens (JSON). Takes about 15 seconds.",
    inputSchema: { url, as: z.enum(Object.keys(TABS)).default("design-md").describe("Which form") },
  },
  async ({ url: u, as }) => {
    try {
      const t = BACKEND === "browserless" ? await designRemote(u, as) : await sl.designText(u, TABS[as]);
      return t ? text(t) : fail("StyleLift read the page but produced no text.");
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "stylelift_setup_check",
  {
    title: "Check StyleLift's setup",
    description: "Says whether Chrome for Testing and the built StyleLift extension were found, and where exports are saved.",
    inputSchema: {},
  },
  async () => {
    const chrome = findChrome(), dist = findDist();
    return text(
      [
        `Chrome for Testing: ${chrome || "NOT FOUND — install it: npx @puppeteer/browsers install chrome@stable --path ~/.cache/puppeteer (or set STYLELIFT_CHROME)"}`,
        `StyleLift extension: ${dist || "NOT FOUND — run `npm run build` in the StyleLift folder (or set STYLELIFT_DIST)"}`,
        `Exports are saved under: ${sl.outRoot}`,
        `Backend: ${BACKEND}${BACKEND === "browserless" ? " (StyleLift's engine in a hosted browser: design systems, html, figma)" : " (StyleLift's extension on this computer: every format)"} · hosted browser token ${hosted().token ? "set" : "not set"}`,
      ].join("\n"),
    );
  },
);

// Drain queued PostHog events briefly; analytics must never block or break shutdown.
const flushPosthog = async () => { try { await posthog.shutdown(3000); } catch {} };
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, async () => { await sl.stop(); await flushPosthog(); process.exit(0); });
// MCP clients usually disconnect by closing stdin, which sends no signal: drain on that too.
process.stdin.once("end", async () => { await flushPosthog(); process.exit(0); });
process.on("exit", () => { try { sl.proc?.kill("SIGKILL"); } catch {} });
await server.connect(new StdioServerTransport());
console.error("[stylelift] MCP server ready (stdio)");
