#!/usr/bin/env node
// StyleLift for AI assistants — an MCP server (stdio). Claude Desktop, Claude Code, Gemini CLI and other MCP clients
// can capture a website the way StyleLift's panel does and get back an editable project: HTML, React, Next.js,
// Elementor, a Figma file, a whole site — or the page's design system as DESIGN.md / Tailwind / CSS variables / tokens.
// The work is done by the StyleLift extension itself (driven in Chrome for Testing, see driver.mjs): the same output
// as its buttons. Only for sites you own or have permission to copy.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { StyleLift, PAGE_FORMATS, SITE_FORMATS, findChrome, findDist } from "./driver.mjs";

const sl = new StyleLift();
const server = new McpServer({ name: "stylelift", version: "0.1.0" });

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
      const t = await sl.designText(u, TABS[as]);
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
      ].join("\n"),
    );
  },
);

for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, async () => { await sl.stop(); process.exit(0); });
process.on("exit", () => { try { sl.proc?.kill("SIGKILL"); } catch {} });
await server.connect(new StdioServerTransport());
console.error("[stylelift] MCP server ready (stdio)");
