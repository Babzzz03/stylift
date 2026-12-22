import type { DesignTokens, Enrichment } from "../shared/types";
import { applyWriteUp, buildDesignModel, EXTRA_KEYS, fmt, type DesignModel, type ModelColor, type ModelComponent } from "./design-model";

// All renderers are pure: token JSON (+ an optional checked AI write-up) -> string. The design model
// (design-model.ts) does the reading; these only write it out. Values always come from the page.

export type Density = "compact" | "extended";

export function humanizeVar(name: string): string {
  return name
    .replace(/^--/, "")
    .replace(/^(color|c|clr|theme|brand|palette)-/, "")
    .replace(/[-_]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (m) => m.toUpperCase());
}

export function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "token"
  );
}

// one model per tokens object, density and write-up (the panel renders several tabs from the same tokens)
const cache = new WeakMap<object, Map<string, DesignModel>>();
export function modelFor(tokens: DesignTokens, enrichment: Enrichment | null, density: Density): DesignModel {
  let byKey = cache.get(tokens);
  if (!byKey) cache.set(tokens, (byKey = new Map()));
  const key = density + (enrichment ? ":" + JSON.stringify(enrichment).length + ":" + (enrichment.theme || "") : "");
  let m = byKey.get(key);
  if (!m) {
    m = applyWriteUp(buildDesignModel(tokens, density), enrichment);
    byKey.set(key, m);
  }
  return m;
}

const GROUPS: [ModelColor["group"], string][] = [
  ["surface", "Surfaces"],
  ["text", "Text"],
  ["border", "Borders"],
  ["accent", "Accents"],
  ["overlay", "See-through layers"],
];
const cell = (s: string) => String(s).replace(/\|/g, "\\|").replace(/\n/g, " ");
const q = (v: string) => (/[\s,]/.test(v) && !/^["']/.test(v) ? `"${v}"` : v);
const stackOf = (family: string, fallbacks?: string, mono = false) =>
  [q(family), ...(fallbacks ? [fallbacks] : [mono ? "ui-monospace, SFMono-Regular, Menlo, monospace" : "ui-sans-serif, system-ui, sans-serif"])].join(", ");

// ── token blocks shared by the CSS, Tailwind and DESIGN.md outputs ───────────

function shadcnMap(m: DesignModel): [string, string][] {
  const by = (tok: string) => m.colors.find((c) => c.token === tok)?.value;
  const first = (g: ModelColor["group"]) => m.colors.find((c) => c.group === g)?.value;
  const primary = m.components.find((c) => c.id === "button-1")?.sample.styles;
  const card = m.components.find((c) => c.kind === "card")?.sample.styles;
  const input = m.components.find((c) => c.kind === "input")?.sample.styles;
  const muted = m.colors.find((c) => c.token === "--color-text-muted" || c.token === "--color-text-tertiary" || c.token === "--color-text-secondary")?.value;
  const surface = by("--color-surface-1");
  const accent = m.colors.find((c) => c.group === "accent")?.value;
  const out: [string, string][] = [];
  const put = (k: string, v?: string) => {
    if (v) out.push([k, v]);
  };
  put("background", m.canvas);
  put("foreground", by("--color-text") || first("text"));
  put("card", card?.background || surface);
  put("card-foreground", card?.color || by("--color-text"));
  put("primary", primary?.background);
  put("primary-foreground", primary?.color);
  put("secondary", surface);
  put("secondary-foreground", by("--color-text"));
  put("muted", surface);
  put("muted-foreground", muted);
  put("accent", accent);
  put("border", by("--color-border") || first("border"));
  put("input", (input?.border || "").match(/#[0-9a-f]{6,8}/i)?.[0] || by("--color-border") || first("border"));
  put("ring", accent || primary?.background);
  return out;
}

function cssBody(m: DesignModel, tokens: DesignTokens, density: Density, forTailwind = false): string[] {
  const L: string[] = [];
  L.push("  /* Colours, named by what they do on the page */");
  for (const c of m.colors) L.push(`  ${c.token}: ${c.value};`);
  if (density === "extended") {
    const map = shadcnMap(m);
    if (map.length) {
      L.push("", "  /* The same colours under shadcn/ui names, for projects that use them */");
      for (const [k, v] of map) L.push(`  --color-${k}: ${v};`);
    }
  }
  if (m.fonts.length) {
    L.push("", "  /* Fonts (with the page's own fallbacks) */");
    for (const f of m.fonts) L.push(`  ${f.token}: ${stackOf(f.family, f.fallbacks, /mono/.test(f.token))};`);
  }
  if (m.steps.length) {
    L.push("", "  /* Type scale */");
    for (const s of m.steps) {
      const r = s.role;
      if (forTailwind) {
        L.push(`  --text-${r}: ${s.size}px;`);
        if (s.lh) L.push(`  --text-${r}--line-height: ${s.lh};`);
        if (s.em) L.push(`  --text-${r}--letter-spacing: ${s.em}em;`);
        L.push(`  --text-${r}--font-weight: ${s.weight};`);
      } else {
        L.push(`  --text-${r}: ${s.size}px;`);
        if (s.lh) L.push(`  --leading-${r}: ${s.lh};`);
        if (s.em) L.push(`  --tracking-${r}: ${s.em}em;`);
        L.push(`  --weight-${r}: ${s.weight};`);
      }
    }
  }
  if (m.spacing.scale.length) {
    L.push("", "  /* Spacing */");
    if (m.spacing.base) L.push(forTailwind ? `  --spacing: ${m.spacing.base}px;` : `  --spacing-unit: ${m.spacing.base}px;`);
    if (!forTailwind || density === "extended") for (const n of m.spacing.scale) L.push(`  --spacing-${n}: ${n}px;`);
  }
  const lay: [string, string | undefined][] = [
    [forTailwind ? "--container-content" : "--max-width", m.layout.maxWidths[0]],
    [forTailwind ? "--container-text" : "--max-width-text", m.layout.maxWidths.find((w, i) => i > 0 && parseFloat(w) < parseFloat(m.layout.maxWidths[0] || "0"))],
    ["--section-padding", m.layout.sectionGap],
    ["--card-padding", m.layout.cardPadding],
    ["--gap", m.layout.elementGap],
  ];
  if (lay.some(([, v]) => v)) {
    L.push("", "  /* Layout */");
    for (const [k, v] of lay) if (v) L.push(`  ${k}: ${v};`);
  }
  if (m.radii.scale.length || m.radii.byElement.length) {
    L.push("", "  /* Corners */");
    for (const r of m.radii.scale) L.push(`  ${r.token}: ${r.value};`);
    for (const r of m.radii.byElement) L.push(`  --radius-${r.element.replace(/s$/, "")}: ${r.value};`);
  }
  if (m.shadows.length) {
    L.push("", "  /* Shadows */");
    for (const s of m.shadows) L.push(`  ${s.token}: ${s.value};`);
  }
  const ease = m.motion.easings[0]?.split(" (")[0];
  if (m.motion.durations.length || ease) {
    L.push("", "  /* Motion */");
    const ds = [...m.motion.durations].map((d) => parseFloat(d)).sort((a, b) => a - b);
    if (ds.length) {
      L.push(`  --duration-fast: ${ds[0]}ms;`);
      if (ds.length > 1) L.push(`  --duration: ${ds[Math.min(1, ds.length - 1)]}ms;`);
      if (ds.length > 2) L.push(`  --duration-slow: ${ds[ds.length - 1]}ms;`);
    }
    if (ease) L.push(`  ${forTailwind ? "--ease-site" : "--ease"}: ${ease};`);
  }
  if (!forTailwind) {
    const own = m.colors.filter((c) => c.cssVar).map((c) => [c.cssVar as string, c.value] as [string, string]);
    const rest = density === "extended" ? Object.entries(tokens.cssVariables || {}).filter(([k]) => !own.some(([o]) => o === k)).slice(0, 120) : [];
    if (own.length || rest.length) {
      L.push("", "  /* The page's own custom properties */");
      for (const [k, v] of [...own, ...rest]) L.push(`  ${k}: ${v};`);
    }
  }
  return L;
}

// ── CSS Variables tab ─────────────────────────────────────────────────────────

export function renderCssVariables(tokens: DesignTokens, density: Density): string {
  const m = modelFor(tokens, null, density);
  return [":root {", ...cssBody(m, tokens, density), "}"].join("\n");
}

// ── Tailwind v4 @theme tab ─────────────────────────────────────────────────────

export function renderTailwind(tokens: DesignTokens, density: Density): string {
  const m = modelFor(tokens, null, density);
  const lines = ["@theme {", ...cssBody(m, tokens, density, true)];
  // a family token by name too (--font-inter), so a class can name the font itself
  const named = m.fonts.map((f) => `  --font-${slugify(f.family)}: ${stackOf(f.family, f.fallbacks, /mono/.test(f.token))};`).filter((l, i, a) => a.indexOf(l) === i);
  if (named.length) lines.push("", "  /* Each font by name */", ...named);
  lines.push("}");
  return lines.join("\n");
}

// ── W3C Design Tokens tab ──────────────────────────────────────────────────────

export function renderDesignTokensJson(tokens: DesignTokens, density: Density, enrichment: Enrichment | null = null): string {
  const m = modelFor(tokens, enrichment, density);
  const color: Record<string, unknown> = {};
  for (const c of m.colors) color[c.token.replace(/^--color-/, "")] = { $value: c.value, $type: "color", $description: `${c.name}: ${c.role}` };
  const fontFamily: Record<string, unknown> = {};
  for (const f of m.fonts) fontFamily[slugify(f.family)] = { $value: stackOf(f.family, f.fallbacks, /mono/.test(f.token)), $type: "fontFamily", $description: f.role };
  const typography: Record<string, unknown> = {};
  for (const s of m.steps)
    typography[s.role] = {
      $type: "typography",
      $value: { fontFamily: s.family, fontSize: `${s.size}px`, fontWeight: s.weight, lineHeight: s.lh ?? "normal", letterSpacing: s.em ? `${s.em}em` : "0" },
    };
  const spacing: Record<string, unknown> = {};
  for (const n of m.spacing.scale) spacing[String(n)] = { $value: `${n}px`, $type: "dimension" };
  const radius: Record<string, unknown> = {};
  for (const r of m.radii.scale) radius[r.token.replace(/^--radius-/, "")] = { $value: r.value, $type: "dimension" };
  for (const r of m.radii.byElement) radius[r.element.replace(/s$/, "")] = { $value: r.value, $type: "dimension", $description: `measured on ${r.element}` };
  const shadow: Record<string, unknown> = {};
  for (const s of m.shadows) shadow[s.token.replace(/^--shadow-/, "")] = { $value: s.value, $type: "shadow", ...(s.uses.length ? { $description: `used on ${s.uses.join("; ")}` } : {}) };
  const duration: Record<string, unknown> = {};
  m.motion.durations.forEach((d, i) => (duration[i ? `d${i + 1}` : "base"] = { $value: d, $type: "duration" }));
  const out: Record<string, unknown> = { color, fontFamily, typography, spacing, radius, shadow };
  if (Object.keys(duration).length) out.duration = duration;
  out.$extensions = {
    "org.stylelift": {
      name: m.name,
      url: m.url,
      measuredAt: m.measuredAt,
      theme: m.theme,
      canvas: m.canvas,
      overview: m.write.overview || overview(m),
      tagline: m.write.theme || tagline(m),
      fonts: m.fonts.map((f) => ({ family: f.family, role: f.role, weights: f.weights, features: f.features, substitutes: f.substitutes })),
      steps: m.steps.map((s) => ({ role: s.role, family: s.family, size: s.size, weight: s.weight, lineHeight: s.lh, letterSpacing: s.em, color: s.color })),
      components: m.components.map((c) => ({ id: c.id, kind: c.kind, name: c.name, label: c.label, note: c.note, count: c.count, onCanvas: c.onCanvas, css: Object.fromEntries(c.css), hover: c.hover ? Object.fromEntries(c.hover) : undefined })),
      spacing: m.spacing,
      layout: m.layout,
      radii: m.radii.byElement,
      motion: m.motion,
      imagery: m.imagery,
      rules: m.rules,
    },
  };
  return JSON.stringify(out, null, 2);
}

// ── DESIGN.md tab ──────────────────────────────────────────────────────────────

const chromatic = (m: DesignModel) => m.colors.filter((c) => c.group === "accent" && c.token !== "--color-primary");
function tagline(m: DesignModel): string {
  const accents = chromatic(m).slice(0, 2);
  const font = m.fonts[0]?.family;
  const p = m.components.find((c) => c.id === "button-1")?.sample.styles;
  const button = p?.background ? `, ${p.background} ${p["border-radius"] === "9999px" ? "pill" : ""} buttons`.replace("  ", " ") : "";
  return `${m.theme === "dark" ? "Dark" : "Light"} ${m.canvas} canvas${font ? `, ${font} type` : ""}${button}${accents.length ? `, ${accents.map((a) => `${a.name.toLowerCase()} ${a.value}`).join(" and ")} accents` : ", neutrals only"}.`;
}

function overview(m: DesignModel): string {
  const parts: string[] = [];
  const canvasUse = m.colors.find((c) => c.token === "--color-bg")?.uses.find((u) => u.endsWith("of the page"));
  parts.push(`${m.name} is a ${m.theme} interface built on ${m.canvas}${canvasUse ? `, which covers ${canvasUse.replace(" of the page", "")} of the page` : ""}.`);
  const f = m.fonts[0];
  if (f) {
    const sizes = m.steps.map((s) => s.size);
    const tight = m.steps.find((s) => s.size >= 40 && s.em < -0.008);
    parts.push(`Type is set in ${f.family}${m.fonts[1] ? ` with ${m.fonts[1].family}` : ""}, at weights ${f.weights.join(", ")}${sizes.length ? ` and sizes from ${Math.min(...sizes)}px to ${Math.max(...sizes)}px` : ""}${tight ? `; large headings are tightened to ${tight.em}em` : ""}.`);
  }
  const accents = chromatic(m);
  if (accents.length) {
    const top = accents.slice(0, 3).map((a) => `${a.name.toLowerCase()} ${a.value} (${a.uses[0]})`);
    parts.push(`Colour comes from ${top.join(", ")}.`);
  } else parts.push("There is no brand colour: the page is built from neutrals.");
  const p = m.components.find((c) => c.id === "button-1");
  if (p) {
    const s = p.sample.styles;
    parts.push(`The main call to action${p.label ? ` ("${p.label}")` : ""} is a ${s.background || ""} button with ${s.color || ""} text and ${s["border-radius"] === "9999px" ? "fully rounded" : `${s["border-radius"] || "square"}`} corners.`.replace(/\s+/g, " "));
  }
  const card = m.components.find((c) => c.kind === "card");
  if (card) {
    const s = card.sample.styles;
    parts.push(`Cards are ${s.background ? `${s.background} ` : ""}${s.border ? `with a ${s.border} border` : s["box-shadow"] ? "lifted with a shadow" : "flat"}${s["border-radius"] ? ` and ${s["border-radius"]} corners` : ""}.`);
  }
  return parts.join(" ");
}

function colorTable(list: ModelColor[]): string[] {
  const out = ["| Name | Value | Token | Role |", "| --- | --- | --- | --- |"];
  for (const c of list) out.push(`| ${cell(c.name)} | \`${c.value}\` | \`${c.token}\` | ${cell(c.role)}${c.merged.length ? ` (also ${c.merged.slice(0, 2).map((v) => `\`${v}\``).join(", ")})` : ""} |`);
  return out;
}

function componentBlock(c: ModelComponent): string[] {
  const out = [`### ${c.name}`, ""];
  if (c.note) out.push(c.note, "");
  const facts = [c.label ? `Example: "${c.label}"` : "", c.count > 1 ? `${fmt(c.count)} on the page` : "", c.onCanvas ? `shown on ${c.onCanvas}` : ""].filter(Boolean);
  if (facts.length) out.push(facts.join(" · "), "");
  out.push("```css", ...c.css.filter(([k]) => !EXTRA_KEYS.includes(k)).map(([k, v]) => `${k}: ${v};`), "```");
  const st = c.sample.styles;
  if (st["link-color"] || st["link-font-size"]) out.push("", `**Links:** ${[st["link-font-size"], st["link-font-weight"] ? `weight ${st["link-font-weight"]}` : "", st["link-color"], st["link-gap"] ? `${st["link-gap"]} apart` : ""].filter(Boolean).join(", ")}`);
  if (st.placeholder) out.push("", `**Placeholder text:** ${st.placeholder}`);
  if (c.hover?.length) out.push("", `**Hover:** ${c.hover.map(([k, v]) => `${k} ${v}`).join(", ")}`);
  if (c.focus?.length) out.push("", `**Focus:** ${c.focus.map(([k, v]) => `${k} ${v}`).join(", ")}`);
  out.push("");
  return out;
}

export function renderDesignMd(tokens: DesignTokens, enrichment: Enrichment | null, density: Density): string {
  const m = modelFor(tokens, enrichment, density);
  const md: string[] = [];
  const date = (m.measuredAt || "").slice(0, 10);
  md.push(`# ${m.name}: Design System`, "");
  md.push(`> ${enrichment?.theme || m.write.theme || tagline(m)}`, "");
  md.push(`**Theme:** ${m.theme} · **Source:** ${m.url}${date ? ` · **Measured:** ${date}` : ""}${m.layout.viewport ? ` at ${m.layout.viewport}` : ""}`, "");
  md.push(m.write.overview || overview(m), "");
  md.push(
    `*Every value in this file was measured from the rendered page: colours, sizes, spacing, corners, shadows, motion and components come from the live CSS, and each colour says where it shows.${enrichment ? ` Names and descriptions were written by AI from those measurements${enrichment.dropped ? `; ${enrichment.dropped} sentence${enrichment.dropped === 1 ? "" : "s"} that named a value the page doesn't use ${enrichment.dropped === 1 ? "was" : "were"} taken out` : ", and checked against them"}.` : ""}*`,
    "",
  );

  // quick reference: what an AI tool needs first
  const by = (tok: string) => m.colors.find((c) => c.token === tok);
  const texts = m.colors.filter((c) => c.group === "text" && c.token.startsWith("--color-text") && !c.token.includes("inverse"));
  const primary = m.components.find((c) => c.id === "button-1");
  const quick: string[] = [];
  quick.push(`- **Background:** \`${m.canvas}\` (\`--color-bg\`)`);
  const surface = by("--color-surface-1");
  if (surface) quick.push(`- **Surface:** \`${surface.value}\` (\`--color-surface-1\`)`);
  if (texts.length) quick.push(`- **Text:** ${texts.slice(0, 3).map((c) => `\`${c.value}\` ${c.name.replace(/^Text /, "").toLowerCase()}`).join(" · ")}`);
  const border = m.colors.find((c) => c.group === "border") || m.colors.find((c) => c.group === "overlay" && c.uses.some((u) => u.includes("border")));
  if (border) quick.push(`- **Border:** \`${border.value}\``);
  // a button colour that's also the main ink is listed under Text and Primary action, not again here
  const accents = m.colors.filter((c) => c.group === "accent" && !m.colors.some((t) => t.group === "text" && t.value === c.value));
  if (accents.length) quick.push(`- **Accent${accents.length > 1 ? "s" : ""}:** ${accents.slice(0, 3).map((c) => `\`${c.value}\` ${c.name.toLowerCase()}`).join(" · ")}`);
  if (primary) {
    const s = primary.sample.styles;
    const fill = s.background || /#[0-9a-f]{6,8}\b/i.exec(s["background-image"] || "")?.[0];
    quick.push(`- **Primary action:** ${fill ? `\`${fill}\` button` : "button"}${s.color ? ` with \`${s.color}\` text` : ""}${s["border-radius"] ? `, ${s["border-radius"]} corners` : ""}`);
  }
  const body = m.steps.find((s) => s.role === "body");
  const heads = m.steps.filter((s) => s.size >= 24);
  if (m.fonts[0]) quick.push(`- **Type:** ${m.fonts.map((f) => f.family).join(" + ")}${body ? ` · body ${body.size}px/${body.weight}` : ""}${heads.length ? ` · headings ${[...new Set(heads.map((s) => s.weight))].sort().join("/")}` : ""}`);
  if (m.radii.byElement.length) quick.push(`- **Corners:** ${m.radii.byElement.map((r) => `${r.element} ${r.value}`).join(" · ")}`);
  if (m.spacing.scale.length) quick.push(`- **Spacing:** ${m.spacing.base ? `${m.spacing.base}px base · ` : ""}${m.spacing.scale.slice(0, 8).join(", ")}px`);
  md.push("## Quick reference", "", ...quick, "");

  // colours
  md.push("## Colors", "");
  for (const [g, title] of GROUPS) {
    const list = m.colors.filter((c) => c.group === g);
    if (!list.length) continue;
    md.push(`### ${title}`, "", ...colorTable(list), "");
  }
  if (density === "extended" && m.extraColors.length) md.push(`Also on the page, too little to be part of the system: ${m.extraColors.slice(0, 16).map((v) => `\`${v}\``).join(" ")}`, "");

  // typography
  md.push("## Typography", "");
  for (const f of m.fonts) {
    md.push(`### ${f.family}`, "");
    md.push(`- **Role:** ${f.role}`);
    if (f.weights.length) md.push(`- **Weights:** ${f.weights.join(", ")}`);
    if (f.sizes.length) md.push(`- **Sizes:** ${f.sizes.length > 6 ? `${f.sizes[0]}px to ${f.sizes[f.sizes.length - 1]}px (${f.sizes.length} sizes)` : f.sizes.map((s) => `${s}px`).join(", ")}`);
    if (f.features) md.push(`- **Font features:** \`font-feature-settings: ${f.features}\``);
    if (f.fallbacks) md.push(`- **Fallbacks:** ${f.fallbacks}`);
    if (f.substitutes.length) md.push(`- **Open-source substitutes:** ${f.substitutes.join(", ")}`);
    if (m.fontSources.length && f === m.fonts[0]) md.push(`- **Loaded from:** ${m.fontSources.join(", ")}`);
    md.push("");
  }
  if (m.steps.length) {
    md.push("### Type scale", "");
    if (m.ratio) md.push(`Sizes follow a ratio of ${m.ratio}.`, "");
    md.push("| Role | Font | Size | Weight | Line height | Letter spacing | Colour | Token |", "| --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const s of m.steps) {
      const lh = s.lh ? `${s.lh}${s.lineHeight.endsWith("px") ? ` (${s.lineHeight})` : ""}` : s.lineHeight;
      const ls = s.em ? `${s.em}em (${s.letterSpacing})` : "0";
      md.push(`| ${s.role}${s.transform ? ` (${s.transform})` : ""} | ${cell(s.family)} | ${s.size}px | ${s.weight} | ${lh} | ${ls} | ${s.color ? `\`${s.color}\`` : ""} | \`${s.token}\` |`);
    }
    md.push("");
  }

  // spacing and layout
  md.push("## Spacing and layout", "");
  const lay: string[] = [];
  if (m.spacing.base) lay.push(`- **Base unit:** ${m.spacing.base}px · **Density:** ${m.spacing.density}`);
  else lay.push(`- **Density:** ${m.spacing.density} (no single base unit: values are hand-picked)`);
  if (m.spacing.scale.length) lay.push(`- **Spacing scale:** ${m.spacing.scale.join(", ")}px`);
  if (m.layout.maxWidths.length) lay.push(`- **Content max widths:** ${m.layout.maxWidths.join(", ")}`);
  if (m.layout.contentWidths.length) lay.push(`- **Centred containers render at:** ${m.layout.contentWidths.join(", ")}`);
  if (m.layout.sectionGap) lay.push(`- **Section padding:** ${m.layout.sectionGap}`);
  if (m.layout.cardPadding) lay.push(`- **Card padding:** ${m.layout.cardPadding}`);
  if (m.layout.elementGap) lay.push(`- **Most used gap:** ${m.layout.elementGap}`);
  if (m.layout.columns.length) lay.push(`- **Grid columns used:** ${m.layout.columns.join(", ")}`);
  if (m.layout.height) lay.push(`- **Page:** ${fmt(m.layout.height)}px tall${m.layout.sections ? `, ${m.layout.sections} full-width sections` : ""}`);
  md.push(...lay, "");
  if (m.write.layout) md.push(m.write.layout, "");

  // corners
  if (m.radii.byElement.length || m.radii.scale.length) {
    md.push("## Corners", "");
    if (m.radii.byElement.length) {
      md.push("| Element | Radius |", "| --- | --- |");
      for (const r of m.radii.byElement) md.push(`| ${r.element} | ${r.value} |`);
      md.push("");
    }
    if (m.radii.scale.length) md.push(`Radius scale: ${m.radii.scale.map((r) => `\`${r.value}\``).join(" · ")}`, "");
  }

  // elevation
  if (m.shadows.length || m.borders.length || m.gradients.length) {
    md.push("## Shadows, borders and gradients", "");
    if (m.write.elevation) md.push(m.write.elevation, "");
    if (m.shadows.length) {
      md.push("| Token | Value | Kind | Used on |", "| --- | --- | --- | --- |");
      for (const s of m.shadows) md.push(`| \`${s.token}\` | \`${cell(s.value)}\` | ${s.kind} | ${s.uses.length ? cell(s.uses.join("; ")) : `${fmt(s.count)} elements`} |`);
      md.push("");
    }
    if (m.borders.length) md.push("**Borders:** " + m.borders.map((b) => `\`${b}\``).join(" · "), "");
    if (m.gradients.length) md.push("**Gradients:**", "", ...m.gradients.map((g) => `- \`${g}\``), "");
  }

  // components
  if (m.components.length) {
    md.push("## Components", "", "Measured from real elements on the page, with their hover and focus rules.", "");
    for (const c of m.components) md.push(...componentBlock(c));
  }

  // motion
  const mo = m.motion;
  if (mo.durations.length || mo.hovers.length || mo.animations.length || mo.libraries.length) {
    md.push("## Motion", "");
    if (m.write.motion) md.push(m.write.motion, "");
    if (mo.durations.length) md.push(`- **Durations:** ${mo.durations.join(", ")}`);
    if (mo.easings.length) md.push(`- **Easing:** ${mo.easings.map((e) => `\`${e}\``).join(", ")}`);
    if (mo.properties.length) md.push(`- **What animates:** ${mo.properties.join(", ")}`);
    if (mo.animations.length) md.push(`- **Animations:** ${mo.animations.map((a) => `\`${a}\``).join(", ")}${mo.keyframes ? ` (${mo.keyframes} @keyframes in the CSS)` : ""}`);
    if (mo.libraries.length) md.push(`- **Libraries:** ${mo.libraries.join(", ")}`);
    md.push(`- **Smooth scrolling:** ${mo.smoothScroll ? "yes" : "no"} · **Reduced motion respected:** ${mo.reducedMotion ? "yes" : "no rules found"}`);
    if (mo.hovers.length) md.push("", "**Hover effects:**", "", ...mo.hovers.map((h) => `- ${h}`));
    md.push("");
  }

  // imagery
  if (m.imagery.length || m.write.imagery) {
    md.push("## Imagery", "");
    if (m.write.imagery) md.push(m.write.imagery, "");
    if (m.imagery.length) md.push(...m.imagery.map((x) => `- ${x.charAt(0).toUpperCase() + x.slice(1)}`), "");
  }

  // rules
  md.push("## Guidelines", "", "**Do**", "");
  for (const d of m.rules.do) md.push(`- ${d}`);
  md.push("", "**Don't**", "");
  for (const d of m.rules.dont) md.push(`- ${d}`);
  md.push("");

  // prompts
  if (m.prompts.length) {
    md.push("## Prompts for AI tools", "", "Paste one into Cursor, Claude Code, Codex, v0 or Lovable with this file in the project.", "");
    m.prompts.forEach((p, i) => md.push(`${i + 1}. ${p}`));
    md.push("");
  }

  // tokens
  // the same model as the tables above (only the extras of the full CSS tab are left out)
  md.push("## Tokens", "", "### CSS variables", "", "```css", ":root {", ...cssBody(m, tokens, "compact"), "}", "```", "");
  if (density === "extended") md.push("### Tailwind v4", "", "```css", "@theme {", ...cssBody(m, tokens, "compact", true), "}", "```", "");
  md.push("---", "", `*Measured by StyleLift from ${m.url}${date ? ` on ${date}` : ""}. Make one for any site at https://stylelift.org*`);
  return md.join("\n");
}
