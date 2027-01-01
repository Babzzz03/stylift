// End-to-end verification of the deterministic pipeline (no browser, no API key).
//
// 1. Bundle the REAL source (extractor + renderers) with esbuild.
// 2. Build a synthetic page in jsdom with known colors, fonts, radii, shadows,
//    spacing, CSS variables, @font-face and assets.
// 3. Run extractDesignTokens() against it and assert the measured tokens.
// 4. Run all four renderers + the markdown converter and assert their output.
//
// Exits non-zero on any failed assertion.
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// ── tiny assertion harness ────────────────────────────────────────────────────
let passed = 0;
const failures = [];
function ok(cond, label) {
  if (cond) {
    passed++;
    console.log(`  ✓ ${label}`);
  } else {
    failures.push(label);
    console.log(`  ✗ ${label}`);
  }
}

// ── 1. bundle the real modules ────────────────────────────────────────────────
const outdir = mkdtempSync(join(tmpdir(), "stylelift-verify-"));
await build({
  entryPoints: {
    extract: "src/extractor/extract.ts",
    render: "src/panel/render.ts",
    markdown: "src/panel/markdown.ts",
  },
  outdir,
  bundle: true,
  format: "esm",
  platform: "neutral",
  logLevel: "silent",
});
const { extractDesignTokens } = await import(pathToFileURL(join(outdir, "extract.js")));
const render = await import(pathToFileURL(join(outdir, "render.js")));
const { markdownToHtml } = await import(pathToFileURL(join(outdir, "markdown.js")));

// ── 2. synthetic page ─────────────────────────────────────────────────────────
const html = `<!doctype html><html><head>
  <style>
    :root { --color-brand: #6e8bff; --color-ink: #11141a; --space-md: 16px; }
    :root, .light-theme { --ds-gray-500: #a8a8a8; }
    @supports (display: grid) { html { --ds-blue: #0072f5; } }
    .dark-theme { --ds-dark-only: #000000; }
    @font-face { font-family: "Waldenburg"; font-weight: 300; font-style: normal;
      src: url("https://cdn.example.com/waldenburg-300.woff2") format("woff2"); }
  </style></head>
  <body>
    <h1>Display heading</h1>
    <p class="lede">Body paragraph one.</p>
    <p>Body paragraph two.</p>
    <button class="cta">Action</button>
    <div class="card">Card surface</div>
    <svg viewBox="0 0 10 10"><path d="M0 0h10v10H0z"/></svg>
    <img src="https://cdn.example.com/hero.png" />
    <img src="data:image/png;base64,${"A".repeat(240)}" />
    <img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" />
    <span class="bgemoji" style="background-image:url('data:image/webp;base64,${"B".repeat(200)}')"></span>
    <video src="https://cdn.example.com/promo.mp4" poster="https://cdn.example.com/poster.jpg"></video>
    <video><source src="https://cdn.example.com/clip.webm" type="video/webm" /></video>
    <picture><source srcset="https://cdn.example.com/wide.avif" /></picture>
  </body></html>`;

const dom = new JSDOM(html, { url: "https://example.com/landing", pretendToBeVisual: true });
const { window } = dom;
const doc = window.document;

// Apply inline styles so jsdom's getComputedStyle returns concrete values.
function css(sel, styles) {
  for (const el of doc.querySelectorAll(sel)) Object.assign(el.style, styles);
}
// CSS variables on :root (also inline so getPropertyValue resolves them in jsdom)
doc.documentElement.style.setProperty("--color-brand", "#6e8bff");
doc.documentElement.style.setProperty("--color-ink", "#11141a");
doc.documentElement.style.setProperty("--space-md", "16px");
for (const [k, v] of [["--ds-gray-500", "#a8a8a8"], ["--ds-blue", "#0072f5"], ["--ds-dark-only", "#000000"]]) doc.documentElement.style.setProperty(k, v);

css("body", { backgroundColor: "rgb(253, 252, 252)", color: "rgb(17, 20, 26)", fontFamily: "Inter, sans-serif", fontSize: "14px", fontWeight: "400", lineHeight: "1.5", margin: "16px" });
css("h1", { fontFamily: "Waldenburg, serif", fontSize: "32px", fontWeight: "300", lineHeight: "1.1", letterSpacing: "-0.02em", color: "rgb(17, 20, 26)" });
css("p", { fontFamily: "Inter, sans-serif", fontSize: "14px", fontWeight: "400", color: "rgb(17, 20, 26)", marginBottom: "16px", marginTop: "-12px" });
// Set the radius longhands explicitly: jsdom does not expand the `border-radius`
// shorthand into corners the way real browsers' getComputedStyle always does.
css(".cta", { backgroundColor: "#6e8bff", color: "#ffffff", borderTopLeftRadius: "9999px", borderTopRightRadius: "9999px", borderBottomRightRadius: "9999px", borderBottomLeftRadius: "9999px", padding: "8px", fontFamily: "Inter, sans-serif", fontSize: "13px", boxShadow: "rgba(0, 0, 0, 0.04) 0px 1px 0px 0px" });
css(".card", { backgroundColor: "rgb(253, 252, 252)", borderTopLeftRadius: "8px", borderTopRightRadius: "8px", borderBottomRightRadius: "8px", borderBottomLeftRadius: "8px", borderTopColor: "rgb(42, 47, 58)", borderTopStyle: "solid", borderTopWidth: "1px", padding: "16px", boxShadow: "rgba(0, 0, 0, 0.08) 0px 4px 12px 0px" });
// SVG fill
const path = doc.querySelector("path");
path.style.fill = "rgb(110, 139, 255)";

// install globals the extractor reads at call time
globalThis.window = window;
globalThis.document = doc;
globalThis.location = window.location;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
if (!globalThis.performance?.getEntriesByType) {
  globalThis.performance = { getEntriesByType: () => [] };
}

// ── 3. run the extractor ──────────────────────────────────────────────────────
const tokens = extractDesignTokens();
console.log("\nExtractor output:");
console.log(`  colors=${tokens.colors.length} families=${tokens.typography.families.length} radii=${tokens.radii.length} shadows=${tokens.shadows.length} spacing=${tokens.spacing.length} cssVars=${Object.keys(tokens.cssVariables).length} fontFaces=${tokens.typography.fontFaces.length}`);

console.log("\nAssertions — extraction:");
const hexes = tokens.colors.map((c) => c.value);
ok(tokens.meta.url === "https://example.com/landing", "meta.url is the page URL");
ok(/^\d{4}-\d{2}-\d{2}T/.test(tokens.meta.extractedAt), "meta.extractedAt is an ISO timestamp");
ok(hexes.includes("#fdfcfc"), "rgb(253,252,252) normalized to #fdfcfc");
ok(hexes.includes("#6e8bff"), "brand #6e8bff captured");
ok(hexes.includes("#11141a"), "ink #11141a captured");
ok(tokens.colors.every((c) => /^#[0-9a-f]{6}([0-9a-f]{2})?$/.test(c.value)), "every color is normalized lowercase hex");
ok(tokens.colors.every((c) => c.count > 0), "every color has a usage count");
const brand = tokens.colors.find((c) => c.value === "#6e8bff");
ok(brand && brand.cssVar === "--color-brand", "brand color mapped back to --color-brand");
ok(tokens.colors[0].count >= tokens.colors[tokens.colors.length - 1].count, "colors sorted by frequency (desc)");
const svgFill = tokens.colors.find((c) => c.usedOn.fill);
ok(!!svgFill, "SVG fill color recorded under usedOn.fill");

ok("--color-brand" in tokens.cssVariables, ":root custom property --color-brand captured");
ok(tokens.cssVariables["--space-md"] === "16px", "non-color CSS var --space-md captured verbatim");
ok(tokens.cssVariables["--ds-gray-500"] === "#a8a8a8" && tokens.cssVariables["--ds-blue"] === "#0072f5", "variables in a selector list and inside @supports are read too");
ok(!("--ds-dark-only" in tokens.cssVariables), "a theme the page isn't using (.dark-theme) is left out");

const fams = tokens.typography.families.map((f) => f.family);
ok(fams.includes("Inter"), "Inter family detected");
ok(fams.includes("Waldenburg"), "Waldenburg family detected");
const inter = tokens.typography.families.find((f) => f.family === "Inter");
ok(inter && inter.likelyRole === "body", "highest-count family (Inter) tagged body");
const wald = tokens.typography.families.find((f) => f.family === "Waldenburg");
ok(wald && wald.weights.includes(300), "Waldenburg weight 300 recorded");
ok(tokens.typography.scale.some((s) => s.size === "32px"), "32px display step present in type scale");
// mirror the extractor's NaN→0 size parsing (jsdom yields the keyword "medium" for unset sizes)
const scalePx = tokens.typography.scale.map((s) => parseFloat(s.size) || 0);
ok(scalePx.length > 0 && scalePx[0] === Math.max(...scalePx), "type scale sorted large→small (largest first)");

ok(tokens.radii.some((r) => r.value === "9999px"), "pill radius 9999px captured");
ok(tokens.radii.some((r) => r.value === "8px"), "card radius 8px captured");
ok(!tokens.radii.some((r) => r.value === "0px"), "zero radii excluded");

ok(tokens.spacing.some((s) => s.value === "16px"), "16px spacing captured");
ok(tokens.spacing.every((s) => s.value !== "0px"), "zero spacing excluded");
ok(tokens.spacing.every((s) => s.value[0] !== "-"), "negative spacing (margin hacks) excluded");

const softShadow = tokens.shadows.find((s) => s.opacity === 0.04);
ok(!!softShadow, "shadow opacity 0.04 parsed from rgba alpha");
const bigShadow = tokens.shadows.find((s) => s.blur === 12 && s.spread === 0);
ok(!!bigShadow, "shadow blur=12 spread=0 parsed from offsets");

ok(tokens.assets.images.some((a) => a.url.endsWith("hero.png") && a.type === "png"), "hero.png catalogued as an image asset");
ok(tokens.assets.videos.some((a) => a.url.endsWith("promo.mp4") && a.type === "mp4"), "promo.mp4 catalogued as a video asset");
ok(tokens.assets.videos.some((a) => a.url.endsWith("clip.webm")), "<video><source> webm catalogued as a video asset");
ok(tokens.assets.images.some((a) => a.url.endsWith("poster.jpg")), "<video> poster catalogued as an image asset");
ok(tokens.assets.images.some((a) => a.inline && a.type === "png" && a.bytes > 80), "inline data: PNG captured with mime type + decoded size");
ok(tokens.assets.images.some((a) => a.inline && a.type === "webp"), "CSS background-image data: URI captured (emoji/icon sprite path)");
ok(!tokens.assets.images.some((a) => a.url.includes("R0lGOD")), "tiny inline tracking pixel/spacer excluded");
ok(tokens.assets.images.some((a) => a.url.endsWith("wide.avif")), "<picture><source> avif catalogued as an image asset");
ok(!tokens.assets.videos.some((a) => a.url.endsWith(".avif") || a.url.endsWith(".png")), "images are not miscategorized as videos");

// @font-face: jsdom exposes family/weight but not src/format (real browsers do both).
const ff = tokens.typography.fontFaces.find((f) => f.family === "Waldenburg");
ok(!!ff && ff.weight === 300, "@font-face Waldenburg (weight 300) parsed from stylesheet");
if (ff && ff.format) ok(/woff2/.test(ff.format), "@font-face woff2 format parsed");
else console.log("  ~ @font-face src/format empty (jsdom CSSOM gap) — exercised against a real browser separately");

// ── 4. renderers ──────────────────────────────────────────────────────────────
console.log("\nAssertions — renderers (no LLM):");
const cssOut = render.renderCssVariables(tokens, "compact");
ok(cssOut.startsWith(":root {") && cssOut.includes("--color-brand: #6e8bff;"), "CSS Variables tab emits :root with the var");
ok(/--radius-(xs|sm|md|lg|full|card|button)\b/.test(cssOut) && /--spacing-\d+:/.test(cssOut), "CSS Variables tab includes radius + spacing scales");

const twOut = render.renderTailwind(tokens, "extended");
ok(twOut.startsWith("@theme {") && twOut.includes("--color-"), "Tailwind v4 tab emits @theme color tokens");
ok(/--font-inter: "?Inter"?,/.test(twOut) && /--font-sans: /.test(twOut), "Tailwind v4 tab emits font tokens (by name and --font-sans)");

const dtOut = render.renderDesignTokensJson(tokens, "compact");
const parsed = JSON.parse(dtOut);
ok(parsed.color && Object.values(parsed.color)[0].$type === "color", "Design Tokens tab is valid W3C JSON ($type:color)");
ok(parsed.fontFamily && Object.keys(parsed.fontFamily).length > 0, "Design Tokens tab includes fontFamily group");

const mdOut = render.renderDesignMd(tokens, null, "compact");
ok(mdOut.includes("| Name | Value | Token | Role |"), "DESIGN.md has the Colors table header");
ok(mdOut.includes("`#6e8bff`"), "DESIGN.md Colors table lists a measured value");
ok(mdOut.includes("## Typography") && mdOut.includes("### Inter"), "DESIGN.md has Typography section per font");
ok(mdOut.includes("**Do**") && mdOut.includes("**Don't**"), "DESIGN.md has DO/DON'T guidelines (heuristic, pre-polish)");

const htmlOut = markdownToHtml(mdOut);
ok(htmlOut.includes("<table>") && htmlOut.includes("<th>Name</th>"), "markdown→HTML renders the colors table");
ok(htmlOut.includes('class="swatch" style="background:#6e8bff"'), "markdown→HTML renders a color swatch for hex values");

// ── 5. enrichment merge (simulated DeepSeek output) ───────────────────────────
console.log("\nAssertions — enrichment merge:");
const enrichment = {
  theme: "Quiet parchment, electric ink.",
  colors: [{ value: "#6e8bff", name: "Electric Periwinkle", role: "Primary action accent" }],
  fonts: [{ family: "Inter", role: "Body & UI", substitutes: ["Inter", "Public Sans"] }],
  do: ["Reserve Electric Periwinkle for primary actions."],
  dont: ["Don't tint large surfaces with the accent."],
};
const polished = render.renderDesignMd(tokens, enrichment, "compact");
ok(polished.includes("> Quiet parchment, electric ink."), "enrichment theme tagline applied");
ok(polished.includes("Electric Periwinkle"), "enrichment color name applied");
ok(polished.includes("Reserve Electric Periwinkle for primary actions."), "enrichment DO applied");
ok(polished.includes("Public Sans"), "enrichment font substitute applied");

// ── buttons drawn on a layer inside them, and controls that only look like buttons ──
// Sentry's pink "Get started" is a <span> in a see-through link, PostHog's orange one sits on a darker edge, and
// PostHog's selected tab is a purple <button>.
console.log("\nAssertions — buttons:");
{
  const page = new JSDOM(`<!doctype html><body style="background-color: rgb(255, 255, 255)">
    <a class="see-through" href="/a"><span data-box="0,0,139,40" style="display: flex; background-color: rgb(255, 75, 193); color: rgb(0, 0, 0); padding: 8px 16px; font-size: 14px">Get started</span></a>
    <a class="edge" href="/b" style="background-color: rgb(205, 132, 7); color: rgb(17, 17, 17)"><span data-box="0,-3,203,45" style="display: block; background-color: rgb(235, 157, 42); color: rgb(0, 0, 0); padding: 8px 20px; font-size: 18px">Start free</span></a>
    <button class="tab" role="tab" aria-selected="true" style="background-color: rgb(182, 42, 217); color: rgb(255, 255, 255); font-size: 14px">Ask anything</button>
    <a class="chip" href="/c" style="background-color: rgb(20, 20, 20); color: rgb(255, 255, 255); padding: 8px 16px; font-size: 14px"><span data-box="10,10,40,16" style="background-color: rgb(0, 255, 0)">Docs</span></a>
    <a class="framer" href="/d" style="background-color: rgb(28, 25, 23); color: rgb(0, 0, 238); padding: 8px 16px; font-size: 12px"><div><p style="color: rgb(255, 255, 255); font-size: 16px; font-weight: 600">Start for free</p></div></a>
    <a class="painted" href="/e" style="color: rgb(255, 255, 255); padding: 8px 16px; font-size: 15px">Learn now</a>
  </body>`, { url: "https://example.com/buttons", pretendToBeVisual: true });
  const rect = (x, y, w, h) => ({ x, y, left: x, top: y, width: w, height: h, right: x + w, bottom: y + h });
  // (jsdom has no ::before: Duolingo's green, as Chrome reports it)
  const none = { getPropertyValue: () => "" };
  const PAINT = { position: "absolute", opacity: "1", backgroundColor: "rgb(88, 204, 2)", width: "330px", height: "46px" };
  const sizes = { painted: [0, 500, 330, 50], "see-through": [0, 0, 139, 40], edge: [0, 0, 203, 47], tab: [0, 200, 326, 40], chip: [0, 300, 90, 40], framer: [0, 400, 144, 38] };
  for (const el of page.window.document.querySelectorAll("body *")) {
    const box = el.dataset.box ? el.dataset.box.split(",").map(Number) : sizes[el.className];
    el.getBoundingClientRect = () => rect(...(box || [0, 0, 0, 0]));
  }
  Object.assign(globalThis, { window: page.window, document: page.window.document, location: page.window.location, getComputedStyle: (el, side) => side && el.className === "painted" ? { ...PAINT, ...none, content: side === "::before" ? '""' : "none" } : side ? { ...none, content: "none" } : page.window.getComputedStyle(el) });
  const found = extractDesignTokens().components || [];
  const btn = (label) => found.find((c) => c.kind === "button" && c.label === label);
  ok(btn("Get started")?.styles.background === "#ff4bc1" && btn("Get started").styles.color === "#000000", `a button drawn by the layer inside a see-through link is found, in that layer's colours (${btn("Get started")?.styles.background})`);
  ok(btn("Start free")?.styles.background === "#eb9d2a" && btn("Start free").height === 47, `the face wins over the darker edge behind it (${btn("Start free")?.styles.background})`);
  ok(!btn("Ask anything"), "a selected tab is not a button");
  ok(btn("Docs")?.styles.background === "#141414", `a small highlight inside a button is not its face (${btn("Docs")?.styles.background})`);
  ok(btn("Learn now")?.styles.background === "#58cc02", `a colour painted by ::before counts as the button's (${btn("Learn now")?.styles.background})`);
  const fr = btn("Start for free")?.styles || {};
  ok(fr.background === "#1c1917" && fr.color === "#ffffff" && fr["font-size"] === "16px" && fr["font-weight"] === "600", `a button's text style is its words', not the link's around them (${fr.color}, ${fr["font-size"]})`);
  ok(!found.some((c) => c.kind === "badge" && /Get started|Start free/.test(c.label || "")), "a button's face is not listed as a badge too");
}

// ── cookie notices, painted layers and the look the first screen leads with ──
console.log("\nAssertions — what belongs to the site:");
{
  const many = Array.from({ length: 12 }, (_, i) => `<button class="opt" data-box="0,${1200 + i * 50},120,40" style="background-color: rgb(240, 240, ${200 + i}); color: rgb(17, 17, 17); font-size: 14px">Option ${"abcdefghijkl"[i]}</button><button data-box="200,${1200 + i * 50},120,40" style="background-color: rgb(240, 240, ${200 + i}); color: rgb(17, 17, 17); font-size: 14px">Option ${"abcdefghijkl"[i]}</button>`).join("");
  const page = new JSDOM(`<!doctype html><body style="background-color: rgb(255, 255, 255)">
    <a href="#main" data-box="0,-60,120,40" style="color: rgb(0, 0, 238)">Skip to the page</a>
    <header data-box="0,0,1000,70" style="background-color: rgb(250, 250, 250)"><a href="/" data-box="0,0,90,40" style="color: rgb(0, 0, 238)"><span style="color: rgb(0, 0, 238)">Lime home</span></a><a href="/p" data-box="120,0,60,40" style="color: rgb(40, 40, 40); font-size: 15px">Pricing</a><a href="/d" data-box="200,0,60,40" style="color: rgb(40, 40, 40); font-size: 15px">Docs</a></header>
    <a class="hero" href="/go" data-box="0,300,140,44" style="background-color: rgb(0, 43, 255); color: rgb(255, 255, 255); padding: 8px 16px; font-size: 15px">Start building</a>
    <a class="layer" href="/talk" data-box="200,300,200,56"><span class="bg" data-box="202,302,196,52" style="position: absolute; background-color: rgb(16, 32, 48)"></span><span class="txt" data-box="222,315,150,30" style="color: rgb(255, 255, 255); font-size: 18px">Talk with our team</span></a>
    <a class="away" href="/later" data-box="450,300,120,40"><span data-box="330,300,120,40" style="position: absolute; background-color: rgb(1, 2, 3)"></span><span data-box="470,310,80,20" style="color: rgb(17, 17, 17); font-size: 15px">Read later</span></a>
    <a class="shade" href="/x" data-box="0,360,220,56" style="background-image: linear-gradient(220deg, rgb(69, 122, 255) 0%, rgb(30, 89, 255) 60%); color: rgb(255, 255, 255); padding: 8px 16px; font-size: 16px">Explore the platform</a>
    <a class="two" href="/vite" data-box="600,300,120,40" style="color: rgb(255, 255, 255); padding: 8px 16px; font-size: 15px">Open it</a>
    ${many}
    <nav data-box="0,90,1,1" style="position: absolute; overflow-x: hidden; overflow-y: hidden"><a href="/h" data-box="0,90,107,14" style="color: rgb(0, 128, 128)">Heard, not seen</a></nav>
    <div class="bar" data-box="0,800,1000,80" style="position: fixed; background-color: rgb(3, 64, 73)"><p style="color: rgb(200, 210, 220)">We use cookies to make the site better.</p><a href="/c" data-box="0,820,90,20" style="color: rgb(0, 0, 238)">Cookie policy</a><button data-box="700,820,125,40" style="background-color: rgb(16, 209, 183); color: rgb(17, 17, 18); font-size: 13px">Ok</button></div>
    <div class="promo" data-box="0,700,400,60" style="position: fixed; background-color: rgb(90, 20, 20)"><p>Our cookies are baked every morning in the shop.</p><button data-box="300,710,90,40" style="background-color: rgb(120, 30, 30); color: rgb(255, 255, 255); font-size: 14px">Order cookies</button></div>
  </body>`, { url: "https://example.com/first", pretendToBeVisual: true });
  for (const el of page.window.document.querySelectorAll("body *")) {
    const [x, y, w, h] = (el.dataset.box || "0,0,0,0").split(",").map(Number);
    el.getBoundingClientRect = () => ({ x, y, left: x, top: y, width: w, height: h, right: x + w, bottom: y + h });
  }
  const none = { getPropertyValue: () => "" };
  const layer = (c) => ({ ...none, content: '""', position: "absolute", opacity: "1", backgroundColor: c, width: "120px", height: "40px" });
  Object.assign(globalThis, { window: page.window, document: page.window.document, location: page.window.location, getComputedStyle: (el, side) => (side ? (el.className === "two" ? layer(side === "::before" ? "rgb(204, 204, 204)" : "rgb(22, 23, 29)") : { ...none, content: "none" }) : page.window.getComputedStyle(el)) });
  const t = extractDesignTokens(), found = t.components || [];
  const btn = (label) => found.find((c) => c.kind === "button" && c.label === label);
  ok(btn("Start building")?.styles.background === "#002bff", "the first screen's filled button is kept, however many commoner looks follow");
  ok(found.filter((c) => c.kind === "button").length === 10, `and the list is still ten long (${found.filter((c) => c.kind === "button").length})`);
  ok(btn("Talk with our team")?.styles.background === "#102030" && btn("Talk with our team").styles.color === "#ffffff", `an empty layer behind the words is the button's colour (${btn("Talk with our team")?.styles.background})`);
  ok(/^linear-gradient\(.*#457aff/.test(btn("Explore the platform")?.styles["background-image"] || ""), `a link whose only background is a gradient is a button (${btn("Explore the platform")?.styles["background-image"]})`);
  ok(!btn("Read later"), "a layer waiting beside a link for its hover isn't");
  ok(btn("Open it")?.styles.background === "#16171d", `::after covers ::before (${btn("Open it")?.styles.background})`);
  ok(!btn("Ok") && !t.colors.some((c) => c.value === "#034049" || c.value === "#10d1b7"), "a cookie notice's buttons and colours are left out");
  ok(!t.colors.some((c) => c.value === "#008080"), "text kept for screen readers in a 1px box is not part of the look");
  ok(t.colors.some((c) => c.value === "#781e1e"), "a shop's own bar about its cookies is kept");
  ok(!t.colors.some((c) => c.value === "#0000ee" && !c.usedOn?.color) && found.find((c) => c.kind === "nav")?.styles["link-color"] === "#282828", `the menu's link colour is its commonest, not the logo link's (${found.find((c) => c.kind === "nav")?.styles["link-color"]})`);
}

// ── the page's background when two colours cover about as much ──
for (const [dark, want, why] of [[330, "#ffffff", "a close call goes to the page's own colour (Deel)"], [600, "#111111", "a page mostly covered by another colour still takes that one"]]) {
  const page = new JSDOM(`<!doctype html><body style="background-color: rgb(255, 255, 255)"><section data-box="0,0,1024,${dark}" style="background-color: rgb(17, 17, 17)">Night</section><section data-box="0,${dark},1024,160" style="background-color: rgb(247, 245, 242)">Sand</section></body>`, { url: "https://example.com/two", pretendToBeVisual: true });
  for (const el of page.window.document.querySelectorAll("body *")) {
    const [x, y, w, h] = el.dataset.box.split(",").map(Number);
    el.getBoundingClientRect = () => ({ x, y, left: x, top: y, width: w, height: h, right: x + w, bottom: y + h });
  }
  Object.assign(globalThis, { window: page.window, document: page.window.document, location: page.window.location, getComputedStyle: (el, side) => (side ? { getPropertyValue: () => "", content: "none" } : page.window.getComputedStyle(el)) });
  const t = extractDesignTokens(), got = t.page?.canvas ?? t.canvas ?? t.layout?.canvas ?? t.surface?.canvas;
  ok(got === want, `${why} (${got})`);
}

// ── summary ───────────────────────────────────────────────────────────────────
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log("FAILURES:");
  for (const f of failures) console.log("  - " + f);
  process.exit(1);
}
console.log("All deterministic-pipeline checks passed ✓");
