// StyleLift's capture engine as source text to run inside any page — a local Chrome, or a hosted one (Browserless):
// the same code the extension injects (src/extractor), bundled once per process.
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
let cached = null;

/** { capture, settle, figma }: functions whose .toString() is injected into the page. */
export async function engine() {
  if (cached) return cached;
  const out = mkdtempSync(join(tmpdir(), "sl-engine-"));
  try {
    await build({
      entryPoints: { cap: join(root, "src/extractor/capture.ts"), settle: join(root, "src/extractor/settle.ts"), fig: join(root, "src/extractor/figma-snapshot.ts"), ext: join(root, "src/extractor/extract.ts"), render: join(root, "src/panel/render.ts"), dai: join(root, "src/panel/design-ai.ts") },
      outdir: out, bundle: true, format: "esm", platform: "neutral", target: "es2021", logLevel: "silent",
    });
    const { capturePage } = await import(pathToFileURL(join(out, "cap.js")));
    const { settleAnimations } = await import(pathToFileURL(join(out, "settle.js")));
    const { figmaSnapshot, figmaCanvasFrames } = await import(pathToFileURL(join(out, "fig.js")));
    const { extractDesignTokens, revealPage } = await import(pathToFileURL(join(out, "ext.js")));
    const render = await import(pathToFileURL(join(out, "render.js")));
    const designAi = await import(pathToFileURL(join(out, "dai.js")));
    cached = { capture: capturePage, settle: settleAnimations, figma: figmaSnapshot, frames: figmaCanvasFrames, tokens: extractDesignTokens, reveal: revealPage, render, designAi };
    return cached;
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

/** The page expression that captures it (as the extension's "This page" does, without the panel's extras). */
export async function captureExpression(opts = {}) {
  const e = await engine();
  return `(async function(){ (${e.settle.toString()})(); const r = await (${e.capture.toString()})(${JSON.stringify(opts)}); return JSON.stringify({ html: r.html, url: r.url, title: r.title, stats: r.stats, warnings: r.warnings }); })()`;
}

/** The page expression that measures its design system (the panel's "Extract from page"): design tokens as JSON.
 *  It scrolls through the page first (and back to the top), so lazy sections and on-scroll reveals are measured too. */
export async function tokensExpression() {
  const e = await engine();
  return `(async function(){ await (${e.reveal.toString()})(); return JSON.stringify((${e.tokens.toString()})()); })()`;
}

/** The design tokens written as the panel writes them: design-md, tailwind, css-variables or design-tokens.
 *  `write` is a checked AI write-up (designWriter().check), which only changes words, never values. */
export async function renderDesign(tokens, as = "design-md", write = null) {
  const { render } = await engine();
  if (as === "tailwind") return render.renderTailwind(tokens, "extended");
  if (as === "css-variables") return render.renderCssVariables(tokens, "extended");
  if (as === "design-tokens") return render.renderDesignTokensJson(tokens, "extended", write);
  return render.renderDesignMd(tokens, write, "extended");
}

/** The AI write-up's prompt and its check (src/panel/design-ai.ts): { request(tokens) → {system, user, model}, check(content, model) }. */
export async function designWriter() {
  const { designAi } = await engine();
  return { request: designAi.writeRequest, check: designAi.checkWriteUp };
}

/** The page expression that measures it as Figma layers (motion off, every picture loaded, walked once). */
export async function figmaExpression() {
  const e = await engine();
  return `(async function(){
    document.querySelectorAll('img[loading="lazy"]').forEach((i) => { i.loading = "eager"; });
    const H = () => Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0);
    for (let y = 0; y < H() && y < 30000; y += Math.round(innerHeight * 0.8)) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 140)); }
    scrollTo(0, 0); await new Promise((r) => setTimeout(r, 900));
    await Promise.race([Promise.all(Array.from(document.images).filter((i) => !i.complete).map((i) => new Promise((r) => { i.onload = i.onerror = r; }))), new Promise((r) => setTimeout(r, 6000))]);
    await document.fonts.ready;
    await (${e.frames.toString()})();
    return JSON.stringify((${e.figma.toString()})());
  })()`;
}
