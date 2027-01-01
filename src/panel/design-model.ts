// The design system as StyleLift reads it: the measured tokens turned into a palette with roles, a type scale,
// spacing, layout, components, motion, imagery and rules. Pure (no DOM), so the panel, the website and the server all
// build the same model from the same tokens. Nothing here invents a value: every colour, size and timing comes from
// the page; this file only sorts, groups, names and explains what was measured.
import type { ColorToken, ComponentSample, DesignTokens, Enrichment, TypeScaleStep } from "../shared/types";

// ── colour math ──────────────────────────────────────────────────────────────

interface RGBA {
  r: number;
  g: number;
  b: number;
  a: number;
}
export function rgbaOf(hex: string): RGBA {
  let h = String(hex || "").replace("#", "");
  if (h.length === 3 || h.length === 4) h = h.split("").map((c) => c + c).join("");
  return {
    r: parseInt(h.slice(0, 2), 16) || 0,
    g: parseInt(h.slice(2, 4), 16) || 0,
    b: parseInt(h.slice(4, 6), 16) || 0,
    a: h.length >= 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1,
  };
}
const hx = (n: number): string => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
/** A see-through colour as it shows over `base`. */
export function over(hex: string, base: string): string {
  const c = rgbaOf(hex);
  if (c.a >= 1) return "#" + hx(c.r) + hx(c.g) + hx(c.b);
  const b = rgbaOf(base);
  return "#" + hx(c.r * c.a + b.r * (1 - c.a)) + hx(c.g * c.a + b.g * (1 - c.a)) + hx(c.b * c.a + b.b * (1 - c.a));
}
const lin = (v: number): number => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
};
export function luminance(hex: string): number {
  const c = rgbaOf(hex);
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
}
export function contrast(a: string, b: string): number {
  const l1 = luminance(a);
  const l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
function oklab(hex: string): { L: number; a: number; b: number } {
  const c = rgbaOf(hex);
  const r = lin(c.r), g = lin(c.g), b = lin(c.b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}
export function chroma(hex: string): number {
  const o = oklab(hex);
  return Math.hypot(o.a, o.b);
}
/** How far apart two colours look (OKLab, × 100: under 2 reads as the same colour). */
export function distance(x: string, y: string): number {
  const p = oklab(x), q = oklab(y);
  return Math.hypot(p.L - q.L, p.a - q.a, p.b - q.b) * 100;
}
function hslHue(hex: string): number {
  const { r, g, b } = rgbaOf(hex);
  const R = r / 255, G = g / 255, B = b / 255;
  const max = Math.max(R, G, B), min = Math.min(R, G, B);
  if (max === min) return 0;
  const d = max - min;
  let h = max === R ? ((G - B) / d) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  h *= 60;
  return h < 0 ? h + 360 : h;
}
export function hueName(hex: string): string {
  const h = hslHue(hex);
  const L = oklab(hex).L;
  const names: [number, string][] = [
    [12, "Red"], [35, "Orange"], [50, "Amber"], [62, "Yellow"], [95, "Lime"], [150, "Green"], [175, "Teal"], [195, "Cyan"],
    [212, "Sky"], [232, "Blue"], [252, "Indigo"], [275, "Violet"], [295, "Purple"], [320, "Fuchsia"], [345, "Pink"], [361, "Red"],
  ];
  let name = (names.find(([max]) => h < max) || names[0])[1];
  if ((name === "Orange" || name === "Amber") && L < 0.5) name = "Brown";
  return name;
}

// ── small helpers ────────────────────────────────────────────────────────────

const num = (v: string | undefined | null): number => {
  const n = parseFloat(String(v ?? ""));
  return Number.isFinite(n) ? n : 0;
};
const round = (n: number, d = 2): number => Math.round(n * 10 ** d) / 10 ** d;
export const fmt = (n: number): string => Math.round(n).toLocaleString("en-US");
const pct = (share: number): string => (share >= 0.095 ? `${Math.round(share * 100)}%` : share >= 0.0095 ? `${round(share * 100, 1)}%` : `${round(share * 100, 2)}%`);
export function slug(s: string): string {
  return (
    String(s)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "token"
  );
}
const uniqueToken = (seen: Map<string, number>, base: string): string => {
  const n = (seen.get(base) || 0) + 1;
  seen.set(base, n);
  return n === 1 ? base : `${base}-${n}`;
};
const isHex = (v: string | undefined): v is string => !!v && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v);
// a pill reads as 9999px; a measured 28.1539px reads as 28.15px
const pill = (v: string): string => (/^[\d.]+(e\+?\d+)?px$/i.test(v) && num(v) >= 999 ? "9999px" : v.replace(/(\d+\.\d{3,})px/g, (_, n) => `${Number(Number(n).toFixed(2))}px`));
/** Words from a semantic class name ("a.Ey56KW_customerCard" → "customer card"); "" for utility classes and hashes. */
export function hintOf(selector: string): string {
  const cls = (selector.split(/[.#]/)[1] || "").replace(/^[A-Za-z0-9]{4,8}_(?=[a-z])/, "").replace(/_[A-Za-z0-9]{4,8}$/, "");
  if (!cls || /[:[\]/\\]|\d{2,}/.test(cls) || /^(w|h|p|m|px|py|mt|mb|bg|text|flex|grid|gap|rounded|border|font|leading|tracking|items|justify|absolute|relative|framer|css|sc|jsx|svelte|chakra|mui|ant|el)-?/i.test(cls)) return "";
  const words = cls
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[-_]+/g, " ")
    .toLowerCase()
    .trim();
  const list = words.split(" ");
  // a site's own slip (class="card undefined") names nothing
  if (list.some((w) => /^(undefined|null|nan|object)$/.test(w))) return "";
  const generic = /^(root|wrapper|wrap|container|inner|outer|content|main|item|items|block|box|layout|page|section|div|span|element|component|module|style|styles|class|default|base|active|hidden|visible|show|hide|light|dark|theme)$/;
  if (!list.every((w) => /^[a-z]{2,}$/.test(w)) || !list.some((w) => w.length >= 4) || list.every((w) => generic.test(w))) return "";
  return words.length <= 32 && list.length <= 4 ? words : "";
}

/** The site's name, from its title and address ("Linear – Plan, build…" on linear.app → "Linear"), and from the name it
 *  gives itself when the title is only a slogan ("… | Generative | Search" on algolia.com isn't called Search). */
export function siteName(title: string, host: string, own = ""): string {
  // (a bare IP address or localhost says nothing about whose site it is: the title has to)
  const root = /^(\d+(\.\d+){3}|localhost|\[.*)$/.test(host) ? "" : (host.split(".").slice(-2, -1)[0] || host.split(".")[0] || "").toLowerCase();
  const plain = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const key = plain(root);
  const parts = String(title || "")
    .split(/\s+(?:[|·•–—\\»-]|>>)\s+|:\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const exact = parts.find((p) => key && plain(p) === key);
  if (exact && exact.length <= 40) return exact;
  const given = own.trim();
  if (given && given.length <= 28 && key && (plain(given) === key || (plain(given).length >= 3 && key.includes(plain(given))))) return given;
  const hit = parts.find((p) => root && p.toLowerCase().includes(root));
  // "Casper Online Mattress Store" on casper.com is Casper
  const first = hit?.split(/\s+/)[0] || "";
  if (key && plain(first) === key) return first.replace(/[^\p{L}\p{N}]+$/u, "");
  if (hit && hit.length <= 40) return hit;
  if (given && given.length <= 28) return given;
  const short = parts.filter((p) => p.length <= 28).sort((a, b) => a.length - b.length)[0];
  if (short && plain(short).length >= 3 && (key.startsWith(plain(short)) || plain(short).startsWith(key))) return short;
  return root ? root.charAt(0).toUpperCase() + root.slice(1) : short || title || "This site";
}

// ── the model ────────────────────────────────────────────────────────────────

export type ColorGroup = "surface" | "text" | "border" | "accent" | "overlay";
export interface ModelColor {
  value: string;
  group: ColorGroup;
  token: string; // --color-…
  name: string;
  role: string;
  uses: string[]; // measured evidence: "88% of the page", "body text (15px)", "primary button background"
  share: string; // short: "88% of page", "1,721 characters"
  cssVar: string | null; // the site's own variable for it
  merged: string[]; // near-identical values folded into this one
  score: number;
}
export interface ModelFont {
  family: string;
  role: string;
  weights: number[];
  sizes: number[];
  features?: string;
  fallbacks?: string;
  substitutes: string[];
  token: string; // --font-…
  share: number; // of characters
}
export interface ModelStep {
  role: string;
  token: string; // --text-…
  family: string;
  size: number;
  weight: number;
  lineHeight: string; // as measured ("72px", "normal")
  lh: number | null; // as a ratio of the size
  letterSpacing: string; // px as measured
  em: number; // letter-spacing in em
  transform?: string;
  color?: string;
  colorToken?: string;
  tags: string[];
  chars: number;
}
export interface ModelShadow {
  token: string;
  value: string;
  kind: "ring" | "inset" | "hairline" | "sm" | "md" | "lg" | "xl";
  uses: string[];
  count: number;
}
export interface ModelComponent {
  id: string; // button-1, card-1…
  kind: ComponentSample["kind"];
  name: string;
  note?: string; // from the AI write-up, checked
  count: number;
  label?: string;
  css: [string, string][];
  hover?: [string, string][];
  focus?: [string, string][];
  onCanvas?: string;
  sample: ComponentSample;
}
export interface DesignModel {
  name: string;
  url: string;
  host: string;
  measuredAt: string;
  theme: "light" | "dark";
  canvas: string;
  description?: string;
  generator?: string;
  colors: ModelColor[];
  extraColors: string[]; // also on the page, not part of the system
  fonts: ModelFont[];
  steps: ModelStep[];
  ratio: string; // "about 1.25 (major third) from 16px" or ""
  spacing: { base: number | null; scale: number[]; density: "compact" | "comfortable" | "spacious" };
  layout: { maxWidths: string[]; contentWidths: string[]; sectionGap?: string; cardPadding?: string; elementGap?: string; columns: string[]; sections: number; height: number; viewport: string };
  radii: { scale: { token: string; value: string }[]; byElement: { element: string; value: string }[] };
  shadows: ModelShadow[];
  borders: string[];
  gradients: string[];
  components: ModelComponent[];
  motion: { durations: string[]; easings: string[]; properties: string[]; animations: string[]; hovers: string[]; libraries: string[]; smoothScroll: boolean; reducedMotion: boolean; keyframes: number };
  imagery: string[]; // measured facts, in words
  rules: { do: string[]; dont: string[] };
  prompts: string[];
  write: Partial<Pick<Enrichment, "overview" | "layout" | "imagery" | "elevation" | "motion" | "theme">>; // the checked AI write-up, if any
  fontSources: string[];
  measuredValues: Set<string>; // every colour (hex) and size (px) measured, for checking words against
}

type Density = "compact" | "extended";

const EASINGS: [string, string][] = [
  ["0.25, 0.1, 0.25, 1", "ease"],
  ["0.42, 0, 1, 1", "ease-in"],
  ["0, 0, 0.58, 1", "ease-out"],
  ["0.42, 0, 0.58, 1", "ease-in-out"],
  ["0.4, 0, 0.2, 1", "standard (Material / Tailwind)"],
  ["0, 0, 0.2, 1", "decelerate (Tailwind ease-out)"],
  ["0.4, 0, 1, 1", "accelerate (Tailwind ease-in)"],
  ["0.25, 0.46, 0.45, 0.94", "easeOutQuad"],
  ["0.215, 0.61, 0.355, 1", "easeOutCubic"],
  ["0.165, 0.84, 0.44, 1", "easeOutQuart"],
  ["0.23, 1, 0.32, 1", "easeOutQuint"],
  ["0.19, 1, 0.22, 1", "easeOutExpo"],
  ["0.16, 1, 0.3, 1", "easeOutExpo (soft)"],
  ["0.645, 0.045, 0.355, 1", "easeInOutCubic"],
  ["0.76, 0, 0.24, 1", "easeInOutQuart"],
  ["0.87, 0, 0.13, 1", "easeInOutExpo"],
  ["0.34, 1.56, 0.64, 1", "easeOutBack (overshoot)"],
];
export function easingName(v: string): string {
  const m = /cubic-bezier\(([^)]+)\)/.exec(v);
  if (!m) return v;
  const key = m[1].split(",").map((x) => String(round(num(x), 3))).join(", ");
  const hit = EASINGS.find(([k]) => k === key);
  return hit ? `${v} (${hit[1]})` : v;
}

const SUBSTITUTES: [RegExp, string[]][] = [
  [/^inter( variable| display| tight)?$/i, ["Inter"]],
  [/sf pro|san francisco|-apple-system|blinkmacsystemfont|system-ui/i, ["Inter", "system-ui"]],
  [/söhne|sohne/i, ["Inter", "Geist"]],
  [/gt america/i, ["Inter", "Public Sans"]],
  [/gt walsheim/i, ["DM Sans", "Plus Jakarta Sans"]],
  [/gt (super|sectra|alpina)|canela|editorial new|tiempos headline|recoleta/i, ["Fraunces", "Playfair Display"]],
  [/tiempos|lyon|publico/i, ["Source Serif 4", "Newsreader"]],
  [/circular/i, ["DM Sans", "Plus Jakarta Sans"]],
  [/graphik|calibre/i, ["Inter", "Figtree"]],
  [/neue haas|haas grotesk|helvetica|arial/i, ["Inter", "Arimo"]],
  [/neue montreal|pp neue/i, ["Inter", "Manrope"]],
  [/aeonik|satoshi|general sans/i, ["Manrope", "Plus Jakarta Sans"]],
  [/suisse/i, ["Inter", "Hanken Grotesk"]],
  [/founders grotesk|untitled sans/i, ["Inter", "Work Sans"]],
  [/geist mono/i, ["Geist Mono", "JetBrains Mono"]],
  [/^geist$/i, ["Geist", "Inter"]],
  [/berkeley mono|sf mono|menlo|monaco|consolas|operator mono|commit mono/i, ["JetBrains Mono", "IBM Plex Mono"]],
  [/mono/i, ["JetBrains Mono", "IBM Plex Mono"]],
  [/grotesk/i, ["Space Grotesk", "Inter"]],
];
function substitutesFor(family: string, google: boolean): string[] {
  if (google) return [family];
  const hit = SUBSTITUTES.find(([re]) => re.test(family));
  return hit ? hit[1].filter((s) => s.toLowerCase() !== family.toLowerCase() || /^inter|geist/i.test(s)) : [];
}

const CSS_ORDER = [
  "background", "background-image", "color", "border", "border-radius", "padding", "height", "font-family", "font-size", "font-weight",
  "line-height", "letter-spacing", "text-transform", "text-decoration", "box-shadow", "backdrop-filter", "opacity", "gap", "position",
  "link-color", "link-font-size", "link-font-weight", "link-gap", "placeholder", "transition",
];
/** Measured styles as valid CSS pairs, in a readable order ("border: bottom: 1px…" → border-bottom; fonts quoted). */
const cssPairs = (o: Record<string, string> | undefined): [string, string][] =>
  Object.entries(o || {})
    .filter(([, v]) => v)
    .sort((a, b) => (CSS_ORDER.indexOf(a[0]) + 1 || 99) - (CSS_ORDER.indexOf(b[0]) + 1 || 99))
    .map(([k, v]): [string, string] => {
      const side = k === "border" ? /^(top|right|bottom|left): (.*)$/.exec(v) : null;
      if (side) return [`border-${side[1]}`, side[2]];
      if (k === "font-family" && /\s/.test(v) && !/^["']/.test(v)) return [k, `"${v}"`];
      return [k, v];
    });
/** Measured notes that aren't CSS properties (nav links, placeholder colour). */
export const EXTRA_KEYS = ["link-color", "link-font-size", "link-font-weight", "link-gap", "placeholder"];

/** Builds the design model from measured tokens. */
export function buildDesignModel(t: DesignTokens, density: Density = "extended"): DesignModel {
  const compact = density === "compact";
  const url = t.meta?.url || "";
  let host = "";
  try {
    host = new URL(url).hostname.replace(/^www\./, "");
  } catch {
    host = "";
  }
  const name = siteName(t.meta?.title || "", host, t.meta?.siteName || "");
  const colors = (t.colors || []).filter((c) => isHex(c.value));
  const hasArea = colors.some((c) => (c.area || 0) > 0);
  const canvas = (t.page?.canvas && isHex(t.page.canvas) ? t.page.canvas : "") || pickCanvas(colors);
  const theme = t.page?.theme || (luminance(canvas) < 0.3 ? "dark" : "light");
  const measured = new Set<string>();
  const note = (v: string | undefined) => {
    if (!v) return;
    for (const m of String(v).toLowerCase().match(/#[0-9a-f]{6}([0-9a-f]{2})?\b/g) || []) measured.add(m.slice(0, 7));
    for (const m of String(v).match(/-?\d*\.?\d+px/g) || []) measured.add(`${round(num(m), 1)}px`);
  };

  // ── components first: the palette names its colours by where they show ──
  const components = classifyComponents(t.components || [], canvas, compact);
  for (const c of components) {
    for (const [, v] of c.css) note(v);
    for (const [, v] of c.hover || []) note(v);
  }

  // where each colour shows in components (evidence, and a weight)
  const compUse = new Map<string, { weight: number; uses: string[] }>();
  const addUse = (hex: string | undefined, use: string, weight: number) => {
    if (!isHex(hex)) return;
    const k = hex.toLowerCase();
    const u = compUse.get(k) || { weight: 0, uses: [] };
    u.weight += weight;
    if (!u.uses.includes(use) && u.uses.length < 4) u.uses.push(use);
    compUse.set(k, u);
  };
  for (const c of components) {
    const s = c.sample.styles;
    const what = c.name.toLowerCase();
    const w = c.kind === "button" ? (c.id === "button-1" ? 6 : 3) : c.kind === "nav" ? 3 : 2;
    addUse(s.background || (c.kind === "button" ? /#[0-9a-f]{6,8}\b/i.exec(s["background-image"] || "")?.[0] : undefined), `${what} background`, w);
    addUse(s.color, `${what} text`, w * 0.7);
    addUse((s.border || "").match(/#[0-9a-f]{6,8}/i)?.[0], `${what} border`, w * 0.5);
    if (s["link-color"]) addUse(s["link-color"], "navigation links", 2);
    if (c.sample.hover?.["background-color"]) addUse(c.sample.hover["background-color"], `${what} hover`, 1);
    if (c.sample.hover?.color) addUse(c.sample.hover.color, `${what} hover text`, 0.5);
  }

  // ── type scale (needed for text colour roles) ──
  const { steps, ratio, body } = buildSteps(t.typography?.scale || [], compact);

  // ── palette ──
  const totalChars = colors.reduce((n, c) => n + (c.chars || 0), 0);
  const sumOf = (k: string) => colors.reduce((n, c) => n + (c.usedOn[k] || 0), 0) || 1;
  const totalBg = sumOf("background-color"), totalText = sumOf("color"), totalBorder = sumOf("border-color");
  const totalFill = colors.reduce((n, c) => n + (c.usedOn.fill || 0) + (c.usedOn.stroke || 0), 0) || 1;
  const totalCount = colors.reduce((n, c) => n + c.count, 0) || 1;
  const textUse = new Map<string, string[]>();
  for (const s of steps) {
    if (!s.color) continue;
    const k = s.color.toLowerCase().slice(0, 7);
    const list = textUse.get(k) || [];
    const kind = s.size >= 24 ? "headings" : s.role.startsWith("body") ? "body text" : s.role;
    const label = `${kind} (${s.size}px)`;
    if (!list.includes(label) && list.length < 3) list.push(label);
    textUse.set(k, list);
  }

  interface Cand {
    c: ColorToken;
    value: string;
    alpha: number;
    group: ColorGroup;
    bg: number;
    text: number;
    border: number;
    fill: number;
    comp: number;
    score: number;
    merged: string[];
  }
  const cands: Cand[] = [];
  for (const c of colors) {
    const value = c.value.toLowerCase();
    const alpha = rgbaOf(value).a;
    if (alpha < 0.02) continue;
    const u = c.usedOn || {};
    if (Object.keys(u).every((k) => k === "box-shadow") && value !== canvas) continue; // lives in the shadows
    const bg = hasArea ? c.area || 0 : (u["background-color"] || 0) / totalBg;
    const text = totalChars ? (c.chars || 0) / totalChars : (u.color || 0) / totalText;
    const border = (u["border-color"] || 0) / totalBorder;
    const fill = ((u.fill || 0) + (u.stroke || 0)) / totalFill;
    const comp = compUse.get(value)?.weight || 0;
    // the browser's own link colours on links that hold no words of their own (a button's outer <a>): nobody sees them
    if (/^#(0000ee|551a8b)$/.test(value) && !c.cssVar && !comp && Object.keys(u).every((k) => /^(color|fill|stroke|border-color)$/.test(k))) continue; // (an icon takes its link's colour)
    let group: ColorGroup;
    if (value === canvas) group = "surface";
    else if (alpha < 0.95) group = "overlay";
    else if (chroma(value) >= 0.05) group = "accent";
    else {
      const best = Math.max(bg * 1.5, text, border, fill * 0.6);
      group = best === bg * 1.5 && bg > 0 ? "surface" : best === border && border > 0 ? "border" : "text";
      if (best === 0) group = u["background-color"] ? "surface" : u["border-color"] ? "border" : "text";
    }
    if (group === "text" && totalChars && text < 0.002 && bg >= 0.005) group = "surface";
    const score = bg * 3 + text * 2 + border + fill * 0.5 + comp * 0.05 + (c.count / totalCount) * 0.3;
    const keep =
      value === canvas ||
      comp > 0 ||
      bg >= 0.002 ||
      text >= 0.004 ||
      border >= 0.03 ||
      (group === "accent" && ((c.chars || 0) >= 10 || (c.area || 0) >= 0.0005 || fill >= 0.02 || c.count >= 4)) ||
      (!hasArea && !totalChars && c.count >= 3) ||
      fill >= 0.08;
    if (keep) cands.push({ c, value, alpha, group, bg, text, border, fill, comp, score, merged: [] });
  }
  cands.sort((a, b) => (b.value === canvas ? 1 : 0) - (a.value === canvas ? 1 : 0) || b.score - a.score);
  const primStyles = components.find((c) => c.id === "button-1")?.sample.styles;
  const primaryFill = (primStyles?.background || /#[0-9a-f]{6,8}\b/i.exec(primStyles?.["background-image"] || "")?.[0])?.toLowerCase();
  // a button drawn with a gradient brings its colour in only through the component: add it so it gets --color-primary
  if (primaryFill && primaryFill !== canvas && !cands.some((x) => x.value === primaryFill) && rgbaOf(primaryFill).a >= 0.95) {
    const prim = components.find((c) => c.id === "button-1");
    const c: ColorToken = { value: primaryFill, cssVar: null, count: prim?.count || 1, usedOn: { "background-image": prim?.count || 1 }, sampleSelectors: prim ? [prim.sample.selector] : [] };
    cands.push({ c, value: primaryFill, alpha: 1, group: "accent", bg: 0, text: 0, border: 0, fill: 0, comp: compUse.get(primaryFill)?.weight || 1, score: 0.01, merged: [] });
  }
  for (const x of [...cands]) {
    if (!primaryFill || x.value !== primaryFill || x.value === canvas || x.alpha < 0.95 || x.group === "accent") continue;
    // a neutral button colour that's also the main ink (Vercel's #171717) stays a text colour and is the primary too
    if (x.group === "text" && x.text >= 0.03) cands.push({ ...x, group: "accent", merged: [], score: x.score * 0.5 });
    else x.group = "accent";
  }
  // colours seen only in a picture's or icon's fills: one per hue is enough (an illustration's five reds are one red)
  const iconOnly = (k: Cand) => k.group === "accent" && k.comp === 0 && k.fill > 0 && k.bg < 0.0005 && k.text < 0.001 && k.border < 0.01;
  const kept: Cand[] = [];
  const extra: string[] = [];
  for (const x of cands) {
    const twin = kept.find((k) => (k.group === x.group && Math.abs(k.alpha - x.alpha) < 0.04 && distance(k.value.slice(0, 7), x.value.slice(0, 7)) < 2) || (iconOnly(k) && iconOnly(x) && hueName(k.value) === hueName(x.value)));
    if (twin) {
      twin.merged.push(x.value);
      twin.bg += x.bg;
      twin.text += x.text;
      twin.border += x.border;
      twin.score += x.score;
      continue;
    }
    kept.push(x);
  }
  const caps: Record<ColorGroup, number> = compact
    ? { surface: 4, text: 4, border: 3, accent: 5, overlay: 3 }
    : { surface: 6, text: 6, border: 4, accent: 8, overlay: 6 };
  const byGroup = (g: ColorGroup) => kept.filter((k) => k.group === g);
  const chosen: Cand[] = [];
  for (const g of ["surface", "text", "border", "accent", "overlay"] as ColorGroup[]) {
    const list = byGroup(g).sort((a, b) => (b.value === canvas ? 1 : 0) - (a.value === canvas ? 1 : 0) || b.score - a.score);
    chosen.push(...list.slice(0, caps[g]));
    for (const x of list.slice(caps[g])) extra.push(x.value);
  }
  for (const c of colors) if (!chosen.some((x) => x.value === c.value.toLowerCase() || x.merged.includes(c.value.toLowerCase())) && !extra.includes(c.value.toLowerCase())) extra.push(c.value.toLowerCase());

  // names and tokens
  const seen = new Map<string, number>();
  const palette: ModelColor[] = [];
  const surfaces = chosen.filter((x) => x.group === "surface");
  const inverse = (x: Cand) => contrast(x.value, canvas) >= 3;
  const surfaceOrder = [
    ...surfaces.filter((x) => x.value === canvas),
    ...surfaces.filter((x) => x.value !== canvas && !inverse(x)).sort((a, b) => distance(a.value, canvas) - distance(b.value, canvas)),
    ...surfaces.filter((x) => x.value !== canvas && inverse(x)).sort((a, b) => b.bg - a.bg),
  ];
  let sn = 0, inv = 0;
  for (const x of surfaceOrder) {
    if (x.value === canvas) palette.push(paint(x, uniqueToken(seen, "--color-bg"), "Canvas"));
    else if (inverse(x)) palette.push(paint(x, uniqueToken(seen, "--color-surface-inverse"), inv++ ? `Inverse surface ${inv}` : "Inverse surface"));
    else palette.push(paint(x, uniqueToken(seen, `--color-surface-${++sn}`), sn === 1 ? "Surface" : sn === 2 ? "Surface raised" : `Surface ${sn}`));
  }
  const texts = chosen.filter((x) => x.group === "text");
  const onInverse = texts.filter((x) => contrast(x.value, canvas) < 2.2);
  const onCanvas = texts.filter((x) => !onInverse.includes(x)).sort((a, b) => contrast(b.value, canvas) - contrast(a.value, canvas));
  const textNames: [string, string][] = [["--color-text", "Text primary"], ["--color-text-secondary", "Text secondary"], ["--color-text-tertiary", "Text tertiary"], ["--color-text-muted", "Text muted"], ["--color-text-subtle", "Text subtle"], ["--color-text-faint", "Text faint"]];
  const isIcon = (x: Cand) => x.fill > x.text * 3 && x.text < 0.003;
  const main = onCanvas.filter((x) => !isIcon(x) && (!totalChars || x.text >= 0.02));
  const ladder: number[][] = [[0], [0, 3], [0, 1, 3], [0, 1, 2, 3], [0, 1, 2, 3, 4], [0, 1, 2, 3, 4, 5]];
  const slots = ladder[Math.min(main.length, ladder.length) - 1] || [];
  main.forEach((x, i) => {
    const [tok, nm] = textNames[slots[i] ?? Math.min(i, textNames.length - 1)];
    palette.push(paint(x, uniqueToken(seen, tok), nm));
  });
  let alt = 0;
  for (const x of onCanvas) {
    if (main.includes(x)) continue;
    if (isIcon(x)) palette.push(paint(x, uniqueToken(seen, "--color-icon"), "Icon"));
    else palette.push(paint(x, uniqueToken(seen, "--color-text-alt"), alt++ ? `Text alt ${alt}` : "Text alt"));
  }
  onInverse.forEach((x, i) => palette.push(paint(x, uniqueToken(seen, "--color-text-inverse"), i ? `Text on inverse ${i + 1}` : "Text on inverse")));
  const borders = chosen.filter((x) => x.group === "border").sort((a, b) => contrast(a.value, canvas) - contrast(b.value, canvas));
  const borderNames = borders.length === 1 ? [["--color-border", "Border"]] : borders.length === 2 ? [["--color-border", "Border"], ["--color-border-strong", "Border strong"]] : [["--color-border-subtle", "Border subtle"], ["--color-border", "Border"], ["--color-border-strong", "Border strong"], ["--color-border-heavy", "Border heavy"]];
  borders.forEach((x, i) => {
    const [tok, nm] = borderNames[Math.min(i, borderNames.length - 1)];
    palette.push(paint(x, uniqueToken(seen, tok), nm));
  });
  const accents = chosen.filter((x) => x.group === "accent").sort((a, b) => b.comp - a.comp || b.score - a.score);
  const hueSeen = new Map<string, number>(), hueTok = new Map<string, number>();
  accents.sort((a, b) => (b.value === primaryFill ? 1 : 0) - (a.value === primaryFill ? 1 : 0));
  let accentTaken = false;
  for (const x of accents) {
    const neutral = chroma(x.value) < 0.05;
    const hue = neutral ? "Primary action" : hueName(x.value);
    const n = (hueSeen.get(hue) || 0) + 1;
    hueSeen.set(hue, n);
    const nm = n === 1 ? hue : `${hue} ${n}`;
    const interactive = (compUse.get(x.value)?.uses || []).some((u) => /button|link|badge|navigation/.test(u));
    let tok = "";
    if (x.value === primaryFill) tok = "--color-primary";
    else if (!accentTaken && interactive && !neutral) {
      tok = "--color-accent";
      accentTaken = true;
    } else {
      // numbered among the hue's own tokens: the first violet that isn't primary or accent is --color-violet, not -2
      const k = (hueTok.get(hue) || 0) + 1;
      hueTok.set(hue, k);
      tok = `--color-${slug(k === 1 ? hue : `${hue} ${k}`)}`;
    }
    palette.push(paint(x, uniqueToken(seen, tok), nm));
  }
  for (const x of chosen.filter((y) => y.group === "overlay")) {
    const base = x.value.slice(0, 7);
    const lum = luminance(base);
    const what = chroma(base) >= 0.05 ? hueName(base) : lum > 0.8 ? "White" : lum < 0.02 ? "Black" : "Grey";
    const p = Math.round(x.alpha * 100);
    palette.push(paint(x, uniqueToken(seen, `--color-${slug(what)}-${p}`), `${what} ${p}%`));
  }
  function paint(x: Cand, token: string, nm: string): ModelColor {
    const uses: string[] = [];
    if (x.value === canvas) uses.push("page background");
    if (x.bg >= 0.0095) uses.push(`${pct(x.bg)} of the page`);
    for (const u of compUse.get(x.value)?.uses || []) uses.push(u);
    for (const u of textUse.get(x.value.slice(0, 7)) || []) if (x.alpha >= 0.95) uses.push(x.group === "surface" ? `also text: ${u}` : u);
    if (x.border >= 0.05 && !uses.some((u) => u.includes("border"))) uses.push(`borders (${fmt(x.c.usedOn["border-color"] || 0)} elements)`);
    const hints = [...new Set(x.c.sampleSelectors.map(hintOf).filter(Boolean))].slice(0, 2);
    if (uses.length < 3 && hints.length) uses.push(...hints.map((h) => `on ${h}`));
    if (!uses.length || (uses.length === 1 && uses[0].endsWith("of the page"))) {
      const u = x.c.usedOn;
      const top = Object.entries(u).filter(([k]) => k !== "box-shadow").sort((a, b) => b[1] - a[1])[0];
      if (top) {
        const what: Record<string, string> = { "background-color": "backgrounds", color: "text", "border-color": "borders", fill: "icon fills", stroke: "icon strokes" };
        uses.push(`${what[top[0]] || top[0]} (${fmt(top[1])} element${top[1] === 1 ? "" : "s"})`);
      }
    }
    if (!uses.length) uses.push(x.group === "overlay" ? "see-through layer" : "accents");
    const share = x.bg >= 0.0095 ? `${pct(x.bg)} of page` : x.c.chars ? `${fmt(x.c.chars)} characters` : `${fmt(x.c.count)} uses`;
    note(x.value);
    for (const m of x.merged) note(m);
    return { value: x.value, group: x.group, token, name: nm, role: roleText(x.group, uses), uses, share, cssVar: x.c.cssVar, merged: x.merged, score: x.score };
  }
  function roleText(_group: ColorGroup, uses: string[]): string {
    const first = uses.slice(0, 3).join(", ");
    return first.charAt(0).toUpperCase() + first.slice(1);
  }
  const tokenOf = (hex?: string): string | undefined => {
    if (!hex) return undefined;
    const h = hex.toLowerCase();
    return palette.find((c) => c.value === h || c.merged.includes(h))?.token;
  };
  for (const s of steps) s.colorToken = tokenOf(s.color);
  for (const s of steps) note(`${s.size}px`);

  // ── fonts ──
  const famChars = (t.typography?.families || []).reduce((n, f) => n + (f.chars || 0), 0);
  const google = (t.page?.fontSources || []).includes("Google Fonts");
  // generic names ("sans-serif", "monospace", "system-ui") are what the browser falls back to, not the site's fonts
  const GENERIC = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-(serif|sans-serif|monospace|rounded)|math|emoji|fangsong|-apple-system|blinkmacsystemfont|inherit|initial)$/i;
  const fams = [...(t.typography?.families || [])].filter((f) => !GENERIC.test(f.family.trim())).sort((a, b) => (b.chars || 0) - (a.chars || 0) || b.count - a.count).slice(0, compact ? 3 : 5);
  const fontSeen = new Map<string, number>();
  const fonts: ModelFont[] = fams.map((f, i) => {
    const mono = /mono|code|consol|menlo|courier/i.test(f.family) || f.likelyRole === "mono";
    const famSteps = steps.filter((s) => s.family === f.family);
    const big = famSteps.filter((s) => s.size >= 28).length;
    const small = famSteps.filter((s) => s.size < 28).length;
    const role = mono ? "Code and technical labels" : i === 0 ? (big ? "Primary: headings, body and interface" : "Primary: body and interface") : big && !small ? "Display: headings" : small && !big ? "Secondary: interface and labels" : "Secondary";
    const weights = famSteps.length ? [...new Set(famSteps.map((s) => s.weight))].sort((a, b) => a - b) : f.weights;
    const sizes = [...new Set((f.sizes || []).map((s) => round(num(s), 1)).filter((n) => n > 0))].sort((a, b) => a - b);
    const fallbacks = f.stack ? f.stack.split(",").slice(1).map((s) => s.trim()).filter(Boolean).slice(0, 5).join(", ") : undefined;
    const tok = uniqueToken(fontSeen, mono ? "--font-mono" : i === 0 ? "--font-sans" : big && !small ? "--font-display" : "--font-secondary");
    return { family: f.family, role, weights, sizes, features: f.features, fallbacks, substitutes: substitutesFor(f.family, google), token: tok, share: famChars ? (f.chars || 0) / famChars : 0 };
  });

  // ── spacing ──
  const sp = new Map<number, number>();
  for (const s of t.spacing || []) {
    if (!/px$/.test(s.value)) continue;
    const n = round(num(s.value) * 2, 0) / 2;
    if (n > 0 && n <= 400) sp.set(n, (sp.get(n) || 0) + s.count);
  }
  const spTotal = [...sp.values()].reduce((a, b) => a + b, 0) || 1;
  const shareDiv = (b: number) => [...sp.entries()].filter(([n]) => n >= b && n % b === 0).reduce((a, [, c]) => a + c, 0) / spTotal;
  // 8 only when the 4s and 12s are rare; a page that also steps by 4 is on a 4px grid
  const s8 = shareDiv(8), s4 = shareDiv(4);
  const base = s8 >= 0.7 && s4 - s8 < 0.1 ? 8 : s4 >= 0.5 ? 4 : null;
  const spScale = [...sp.entries()]
    .filter(([n, c]) => Number.isInteger(n) && n >= 2 && n <= 256 && c >= Math.max(2, spTotal * 0.004))
    .sort((a, b) => b[1] - a[1])
    .slice(0, compact ? 10 : 18)
    .map(([n]) => n)
    .sort((a, b) => a - b);
  const weighted: number[] = [];
  for (const [n, c] of sp) if (n <= 64) for (let i = 0; i < Math.min(c, 400); i++) weighted.push(n);
  weighted.sort((a, b) => a - b);
  const median = weighted.length ? weighted[Math.floor(weighted.length / 2)] : 12;
  const spacingDensity: "compact" | "comfortable" | "spacious" = median <= 8 ? "compact" : median <= 16 ? "comfortable" : "spacious";
  for (const n of spScale) note(`${n}px`);

  // ── layout ──
  const L = t.layout;
  const firstCard = components.find((c) => c.kind === "card");
  const layout = {
    maxWidths: (L?.maxWidths || []).slice(0, 3).map((x) => x.value),
    contentWidths: (L?.contentWidths || []).slice(0, 2).map((x) => x.value),
    sectionGap: L?.sectionPadding?.[0]?.value,
    cardPadding: firstCard?.sample.styles.padding,
    elementGap: L?.gaps?.[0]?.value,
    columns: (L?.columns || []).slice(0, 4).map((x) => x.value),
    sections: L?.sections || 0,
    height: t.page?.height || 0,
    viewport: t.page ? `${t.page.viewport.width}×${t.page.viewport.height}` : "",
  };
  for (const v of [...layout.maxWidths, ...layout.contentWidths, layout.sectionGap, layout.elementGap, layout.cardPadding]) note(v);

  // ── radii ──
  const rad = new Map<string, number>();
  for (const r of t.radii || []) {
    const v = pill(r.value);
    rad.set(v, (rad.get(v) || 0) + r.count);
  }
  const radTotal = [...rad.values()].reduce((a, b) => a + b, 0) || 1;
  const radList = [...rad.entries()]
    .filter(([v, c]) => c >= Math.max(2, radTotal * 0.01) && (/px$/.test(v) || v === "50%"))
    .sort((a, b) => b[1] - a[1])
    .slice(0, compact ? 6 : 9)
    .map(([v]) => v)
    .sort((a, b) => (a === "50%" ? 1e6 : num(a)) - (b === "50%" ? 1e6 : num(b)));
  const sizeNames = ["xs", "sm", "md", "lg", "xl", "2xl", "3xl", "4xl"];
  let si = radList.filter((v) => v !== "9999px" && v !== "50%").length <= 4 ? 1 : 0;
  const radScale = radList.map((v) => ({ token: v === "9999px" ? "--radius-full" : v === "50%" ? "--radius-circle" : `--radius-${sizeNames[Math.min(si++, sizeNames.length - 1)]}`, value: v }));
  const byElement: { element: string; value: string }[] = [];
  const radOf = (kind: string, label: string) => {
    const c = components.find((x) => x.kind === kind && x.sample.styles["border-radius"]);
    if (c) byElement.push({ element: label, value: pill(c.sample.styles["border-radius"]) });
  };
  const primary = components.find((c) => c.id === "button-1");
  if (primary?.sample.styles["border-radius"]) byElement.push({ element: "buttons", value: pill(primary.sample.styles["border-radius"]) });
  else radOf("button", "buttons");
  radOf("input", "inputs");
  radOf("card", "cards");
  radOf("badge", "badges");
  if (t.imagery?.radii?.[0]) byElement.push({ element: "images", value: pill(t.imagery.radii[0].value) });
  for (const r of radScale) note(r.value);

  // ── shadows ──
  const shadows: ModelShadow[] = [];
  const shadowSeen = new Map<string, number>();
  const kept2 = new Map<string, ModelShadow>();
  for (const s of t.shadows || []) {
    const clean = cleanShadow(s.value);
    if (!clean) continue;
    const prev = kept2.get(clean);
    if (prev) {
      prev.count += s.count;
      continue;
    }
    const layers = splitTop(clean);
    const geo = layers.map((l) => (l.replace(/(rgba?|hsla?)\([^)]*\)|#[0-9a-f]{3,8}/gi, "").match(/-?[\d.]+px/g) || []).map(num));
    const kind: ModelShadow["kind"] = layers.every((l) => /inset/.test(l))
      ? "inset"
      : geo.every((g) => (g[0] || 0) === 0 && (g[1] || 0) === 0 && (g[2] || 0) === 0 && (g[3] || 0) > 0)
        ? "ring"
        : Math.max(...geo.map((g) => g[2] || 0)) <= 2
          ? "hairline"
          : Math.max(...geo.map((g) => g[2] || 0)) <= 8
            ? "sm"
            : Math.max(...geo.map((g) => g[2] || 0)) <= 20
              ? "md"
              : Math.max(...geo.map((g) => g[2] || 0)) <= 40
                ? "lg"
                : "xl";
    const uses = components.filter((c) => c.sample.styles["box-shadow"] && cleanShadow(c.sample.styles["box-shadow"]) === clean).map((c) => c.name.toLowerCase());
    const sh: ModelShadow = { token: "", value: clean, kind, uses, count: s.count };
    kept2.set(clean, sh);
    shadows.push(sh);
  }
  shadows.sort((a, b) => b.uses.length - a.uses.length || b.count - a.count);
  shadows.splice(compact ? 5 : 8);
  for (const s of shadows) {
    const on = s.uses[0] || "";
    const by = /^primary button/.test(on) ? "button" : /button/.test(on) ? "button-alt" : /^card/.test(on) ? "card" : /badge/.test(on) ? "badge" : /navigation/.test(on) ? "nav" : /input/.test(on) ? "input" : /footer/.test(on) ? "footer" : s.kind;
    s.token = uniqueToken(shadowSeen, `--shadow-${by}`);
    note(s.value);
  }

  // ── motion ──
  const M = t.motion;
  const hovers: string[] = [];
  for (const c of components) {
    const h = c.sample.hover;
    if (!h) continue;
    const s = c.sample.styles;
    const parts: string[] = [];
    if (h["background-color"]) parts.push(`background ${s.background || "transparent"} → ${h["background-color"]}`);
    if (h.color) parts.push(`text ${s.color || ""} → ${h.color}`.replace("  ", " "));
    if (h["border-color"]) parts.push(`border → ${h["border-color"]}`);
    if (h.transform) parts.push(`transform ${h.transform}`);
    if (h.opacity) parts.push(`opacity ${h.opacity}`);
    if (h["box-shadow"]) parts.push(`shadow → ${h["box-shadow"]}`);
    if (h["text-decoration-line"]) parts.push(`underline ${h["text-decoration-line"]}`);
    if (parts.length && hovers.length < (compact ? 4 : 8)) hovers.push(`${c.name}: ${parts.join(", ")}`);
  }
  const motion = {
    durations: (M?.durations || []).slice(0, 4).map((d) => d.value),
    easings: (M?.easings || []).slice(0, 3).map((e) => easingName(e.value)),
    properties: (M?.properties || []).slice(0, 5).map((p) => p.value),
    animations: (M?.animations || []).slice(0, compact ? 3 : 6).map((a) => {
      const [nm, ...rest] = a.value.split(" ");
      const parts = nm.split("_").filter(Boolean);
      const last = parts[parts.length - 1] || nm;
      const clean = parts.length > 1 && /^[a-zA-Z][a-zA-Z0-9-]{3,}$/.test(last) && parts.slice(0, -1).every((p) => p.length <= 8) ? last : nm;
      return [clean, ...rest].join(" ");
    }),
    hovers,
    libraries: M?.libraries || [],
    smoothScroll: !!M?.smoothScroll,
    reducedMotion: !!M?.reducedMotion,
    keyframes: M?.keyframes || 0,
  };

  // ── imagery, in words ──
  const I = t.imagery;
  const imagery: string[] = [];
  if (I) {
    const n = (k: number, one: string, many: string) => `${fmt(k)} ${k === 1 ? one : many}`;
    if (I.images) imagery.push(`${n(I.images, "picture", "pictures")}${I.largeImages ? `, ${fmt(I.largeImages)} of them half the screen wide or more` : ""}`);
    if (I.illustrations) imagery.push(`${n(I.illustrations, "large SVG illustration or diagram", "large SVG illustrations or diagrams")}`);
    if (I.icons) imagery.push(`${n(I.icons, "small SVG icon", "small SVG icons")} (32px or less)`);
    if (I.logoRows) imagery.push(`${n(I.logoRows, "row", "rows")} of logos`);
    if (I.avatars) imagery.push(`${n(I.avatars, "round avatar", "round avatars")}`);
    if (I.videos) imagery.push(`${n(I.videos, "video", "videos")}`);
    if (I.canvases) imagery.push(`${n(I.canvases, "drawn canvas (WebGL or 2D)", "drawn canvases (WebGL or 2D)")}`);
    if (I.backgroundPhotos) imagery.push(`${n(I.backgroundPhotos, "large background picture", "large background pictures")}`);
    if (I.grayscale) imagery.push(`${n(I.grayscale, "picture shown in greyscale", "pictures shown in greyscale")}`);
    if (I.radii?.length) imagery.push(`pictures have ${I.radii.slice(0, 2).map((r) => pill(r.value)).join(" or ")} corners`);
    if (!I.images && !I.videos && !I.canvases && !I.illustrations) imagery.push("no photos or video: the page is type, colour and interface");
  }

  const model: DesignModel = {
    name,
    url,
    host,
    measuredAt: t.meta?.extractedAt || "",
    theme,
    canvas,
    description: t.page?.description,
    generator: t.page?.generator,
    colors: palette,
    extraColors: extra.slice(0, compact ? 0 : 24),
    fonts,
    steps,
    ratio,
    spacing: { base, scale: spScale, density: spacingDensity },
    layout,
    radii: { scale: radScale, byElement },
    shadows,
    borders: (t.borders || []).slice(0, compact ? 3 : 6).map((b) => b.value),
    gradients: (t.gradients || []).slice(0, compact ? 2 : 4).map((g) => g.value),
    components,
    motion,
    imagery,
    rules: { do: [], dont: [] },
    prompts: [],
    write: {},
    fontSources: t.page?.fontSources || [],
    measuredValues: measured,
  };
  for (const b of model.borders) note(b);
  for (const g of model.gradients) note(g);
  for (const v of [...(t.typography?.scale || [])]) {
    note(v.size);
    note(v.lineHeight);
    note(v.letterSpacing);
  }
  for (const c of colors) note(c.value);
  model.rules = buildRules(model, body);
  model.prompts = buildPrompts(model, body);
  return model;
}

function pickCanvas(colors: ColorToken[]): string {
  const bgs = colors.filter((c) => (c.usedOn["background-color"] || 0) > 0 && rgbaOf(c.value).a >= 1);
  const byArea = [...bgs].sort((a, b) => (b.area || 0) - (a.area || 0))[0];
  if (byArea && byArea.area) return byArea.value.toLowerCase();
  const byUse = [...bgs].sort((a, b) => (b.usedOn["background-color"] || 0) - (a.usedOn["background-color"] || 0))[0];
  return byUse ? byUse.value.toLowerCase() : "#ffffff";
}

function splitTop(value: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of value) {
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
/** A box-shadow without empty layers (transparent, or all zero). */
export function cleanShadow(v: string): string {
  if (!v || v === "none") return "";
  return splitTop(v)
    .filter((l) => {
      const cm = l.match(/(rgba?|hsla?)\([^)]*\)|#[0-9a-f]{3,8}/i);
      let a = 1;
      if (cm) {
        if (cm[0][0] === "#") a = rgbaOf(cm[0]).a;
        else {
          const parts = cm[0].replace(/^[a-z]+\(|\)$/gi, "").split(/[,/\s]+/).filter(Boolean);
          a = parts.length >= 4 ? (parts[3].endsWith("%") ? num(parts[3]) / 100 : num(parts[3])) : 1;
        }
      }
      const nums = (l.replace(/(rgba?|hsla?)\([^)]*\)|#[0-9a-f]{3,8}/gi, "").match(/-?[\d.]+px/g) || []).map(num);
      return a > 0.001 && nums.some((n) => n !== 0);
    })
    .join(", ");
}

// ── type scale ───────────────────────────────────────────────────────────────

function buildSteps(scale: TypeScaleStep[], compact: boolean): { steps: ModelStep[]; ratio: string; body: ModelStep | null } {
  const withChars = scale.some((s) => (s.chars || 0) > 0);
  const merged = new Map<string, { s: TypeScaleStep; chars: number; tags: Record<string, number> }>();
  for (const s of scale) {
    const size = round(num(s.size), 1);
    if (size < 9) continue;
    const weight = s.chars || !withChars ? s.chars || s.count : 0;
    if (withChars && !s.chars) continue;
    const key = `${size}|${s.weight}|${s.family}`;
    const m = merged.get(key);
    if (!m) merged.set(key, { s, chars: weight, tags: { ...(s.tags || {}) } });
    else {
      if (weight > (m.s.chars || m.s.count)) m.s = s;
      m.chars += weight;
      for (const [k, v] of Object.entries(s.tags || {})) m.tags[k] = (m.tags[k] || 0) + v;
    }
  }
  const all = [...merged.values()];
  const total = all.reduce((n, m) => n + m.chars, 0) || 1;
  const isMono = (f: string) => /mono|code|consol|menlo|courier/i.test(f);
  const bodyM = all.filter((m) => !isMono(m.s.family) && num(m.s.size) >= 13 && num(m.s.size) <= 20).sort((a, b) => b.chars - a.chars)[0] || all.sort((a, b) => b.chars - a.chars)[0];
  const bodySize = bodyM ? num(bodyM.s.size) : 16;
  const heading = (m: { tags: Record<string, number> }) => Object.keys(m.tags).some((k) => /^h[1-6]$/.test(k));
  const largest = Math.max(0, ...all.map((m) => num(m.s.size)));
  let picked = all.filter((m) => m === bodyM || m.chars >= Math.max(8, total * 0.004) || heading(m) || num(m.s.size) === largest);
  // one style per size and weight is enough; keep the most used, largest first, up to the cap
  picked = picked.sort((a, b) => b.chars - a.chars).slice(0, compact ? 9 : 14).sort((a, b) => num(b.s.size) - num(a.s.size) || b.chars - a.chars);
  // names by size: one base name per distinct size, then the other weights at that size by weight name
  const sizes = [...new Set(picked.map((m) => round(num(m.s.size), 1)))].sort((x, y) => y - x);
  const ladder = (list: number[], names: string[][]): Map<number, string> => {
    const out = new Map<number, string>();
    const set = names[Math.min(list.length, names.length) - 1] || [];
    list.forEach((sz, i) => out.set(sz, set[i] || `${set[set.length - 1] || "size"}-${i + 1 - set.length + 1}`));
    return out;
  };
  const display = sizes[0] >= 40 && sizes[0] > bodySize ? sizes[0] : null;
  const headingSizes = sizes.filter((sz) => sz !== display && sz >= 28 && sz > bodySize);
  const subSizes = sizes.filter((sz) => sz !== display && sz < 28 && sz >= 20 && sz > bodySize);
  const leadSizes = sizes.filter((sz) => sz !== display && sz < 20 && sz > bodySize);
  const smallSizes = sizes.filter((sz) => sz < bodySize);
  const base = new Map<number, string>();
  if (display) base.set(display, "display");
  for (const [k, v] of ladder(headingSizes, [["heading"], ["heading-lg", "heading"], ["heading-xl", "heading-lg", "heading"], ["heading-xl", "heading-lg", "heading", "heading-sm"], ["heading-2xl", "heading-xl", "heading-lg", "heading", "heading-sm"]])) base.set(k, v);
  for (const [k, v] of ladder(subSizes, [["subheading"], ["subheading-lg", "subheading"], ["subheading-lg", "subheading", "subheading-sm"]])) base.set(k, v);
  for (const [k, v] of ladder(leadSizes, [["body-lg"], ["body-xl", "body-lg"], ["body-xl", "body-lg", "body-lg-2"]])) base.set(k, v);
  for (const [k, v] of ladder(smallSizes, [["body-sm"], ["body-sm", "caption"], ["body-sm", "caption", "micro"], ["body-sm", "label", "caption", "micro"], ["body-sm", "label", "caption", "micro", "micro-2"]])) base.set(k, v);
  base.set(bodySize, "body");
  const weightName = (w: number) => (w <= 300 ? "light" : w < 450 ? "regular" : w < 550 ? "medium" : w < 650 ? "semibold" : w < 750 ? "bold" : "black");
  const steps: ModelStep[] = [];
  const used = new Set<string>();
  const firstAt = new Map<number, (typeof picked)[number]>();
  for (const m of [...picked].sort((x, y) => y.chars - x.chars)) {
    const sz = round(num(m.s.size), 1);
    if (!isMono(m.s.family) && !firstAt.has(sz)) firstAt.set(sz, m);
  }
  if (bodyM) firstAt.set(bodySize, bodyM);
  for (const m of picked) {
    const s = m.s;
    const size = round(num(s.size), 1);
    let role = isMono(s.family) ? "code" : base.get(size) || "text";
    if (!isMono(s.family) && firstAt.get(size) !== m) role = `${role}-${weightName(s.weight)}`;
    let r = role;
    for (let n = 2; used.has(r); n++) r = `${role}-${n}`;
    used.add(r);
    role = r;
    const lhPx = s.lineHeight === "normal" ? null : s.lineHeight.endsWith("px") ? num(s.lineHeight) : num(s.lineHeight) * size;
    const lsPx = num(s.letterSpacing);
    steps.push({
      role,
      token: `--text-${role}`,
      family: s.family,
      size,
      weight: s.weight,
      lineHeight: s.lineHeight,
      lh: lhPx ? round(lhPx / size, 2) : null,
      letterSpacing: s.letterSpacing === "0" ? "0" : s.letterSpacing,
      em: size ? round(lsPx / size, 3) : 0,
      transform: s.transform,
      color: s.color,
      tags: Object.entries(m.tags).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k),
      chars: m.chars,
    });
  }
  const body = steps.find((s) => s.role === "body") || null;
  // a modular ratio, only when the sizes really follow one
  let ratio = "";
  const ups = [...new Set(steps.filter((s) => s.size >= bodySize && s.role !== "code").map((s) => s.size))].sort((a, b) => a - b);
  if (ups.length >= 3) {
    const known: [number, string][] = [[1.067, "minor second"], [1.125, "major second"], [1.2, "minor third"], [1.25, "major third"], [1.333, "perfect fourth"], [1.414, "augmented fourth"], [1.5, "perfect fifth"], [1.618, "golden ratio"]];
    let best: [number, string, number] | null = null;
    for (const [r, label] of known) {
      const fit = ups.filter((s) => {
        const k = Math.log(s / bodySize) / Math.log(r);
        return Math.abs(k - Math.round(k)) < 0.18;
      }).length / ups.length;
      if (!best || fit > best[2]) best = [r, label, fit];
    }
    if (best && best[2] >= 0.8) ratio = `about ${best[0]} (${best[1]}) from ${bodySize}px`;
  }
  return { steps, ratio, body };
}

// ── components ───────────────────────────────────────────────────────────────

function classifyComponents(list: ComponentSample[], canvas: string, compact: boolean): ModelComponent[] {
  const out: ModelComponent[] = [];
  const make = (s: ComponentSample, id: string, name: string): ModelComponent => ({
    id,
    kind: s.kind,
    name,
    count: s.count,
    label: s.label,
    css: cssPairs(s.styles),
    hover: s.hover ? cssPairs(s.hover) : undefined,
    focus: s.focus ? cssPairs(s.focus) : undefined,
    onCanvas: s.onCanvas,
    sample: s,
  });
  // buttons: the strongest filled one is the primary; the rest by how they're drawn
  // a skip link is hidden until focused, and a media control isn't a call to action
  const skip = (b: ComponentSample) => /^skip\b/i.test((b.label || "").trim());
  const control = (b: ComponentSample) => /^(play|pause|mute|unmute|close|menu|open menu|next|prev|previous|back|toggle\b.*|search|support|help|(live |open )?chat|chat with us|ask \w+|[^\p{L}\p{N}]+)$/iu.test((b.label || "").trim());
  // a cookie banner's choices aren't the site's call to action either (Netlify's "Accept All" came out as its primary)
  const consent = (b: ComponentSample) => /^((yes,? )?(i )?(accept|allow|reject|decline|deny|refuse|agree)( to)?( all| necessary| essential| only)*( cookies?)?( (&|and) (close|continue))?|cookies? (settings|preferences)|manage( (cookies|preferences|consent))?|got it|ok(ay)?)[.!]?$/i.test((b.label || "").trim());
  const buttons = list
    .filter((c) => c.kind === "button" && !skip(c))
    .map((b) => {
      const on = b.onCanvas || canvas;
      // a gradient fill counts by its first colour (Superhuman's hero button is one dark indigo drawn as a gradient)
      const grad = /#[0-9a-f]{6,8}\b/i.exec(b.styles["background-image"] || "")?.[0]?.toLowerCase();
      const bg = b.styles.background || grad;
      const filled = (!!bg && rgbaOf(bg).a >= 0.03 && distance(over(bg, on), on) > 3) || !!b.styles["background-image"];
      const outlined = !!b.styles.border && !b.styles.border.includes(":");
      // (small capitals in a tall button are still a call to action: Together's 11px "START BUILDING")
      const size = num(b.styles["font-size"]);
      const big = b.height >= 32 && (size >= 12 || (size >= 11 && b.height >= 38));
      const pop = filled && bg ? contrast(over(bg, on), on) : 1;
      return { b, filled, outlined, big, pop, fill: bg };
    });
  // the primary is the filled call to action the page repeats, on its own background, in its own colour if it has one;
  // contrast helps but doesn't decide (Wise's lime "Send money now" beats a lone dark "Sign up" on the lime hero)
  const family = (x: (typeof buttons)[number]) => buttons.filter((y) => y.b.styles.background === x.b.styles.background && y.b.styles.color === x.b.styles.color).reduce((n, y) => n + y.b.count, 0);
  const onPage = (x: (typeof buttons)[number]) => !x.b.onCanvas || distance(x.b.onCanvas, canvas) < 6;
  // the first screen counts for the look as a whole (Wise's lime button shows first as "Change", then ten times below)
  const firstScreen = (x: (typeof buttons)[number]) => buttons.some((y) => y.b.styles.background === x.b.styles.background && y.b.styles.color === x.b.styles.color && y.b.top !== undefined && y.b.top < 900);
  const solid = (x: (typeof buttons)[number]) => !!x.fill && rgbaOf(x.fill).a >= 0.5;
  // words that ask for the first step ("Quickstart" over "Read the release notes", "Start building" over "Customer stories")
  const calls = (b: ComponentSample) => /^(get|start|quick ?start|try|sign up|join|create|book|request|talk (to|with)|contact|buy|shop|order|download|open an?|claim)\b/i.test((b.label || "").trim());
  const primScore = (x: (typeof buttons)[number]) => {
    const bg = x.fill;
    return (
      0.4 * Math.min(1, Math.log2(1 + family(x)) / Math.log2(11)) +
      0.25 * (Math.min(x.pop, 8) / 8) +
      0.15 * (bg && chroma(bg.slice(0, 7)) >= 0.05 ? 1 : 0) +
      0.15 * (onPage(x) ? 1 : 0) +
      0.05 * (x.b.height >= 40 ? 1 : 0) +
      0.2 * (firstScreen(x) ? 1 : 0) +
      0.12 * (calls(x.b) ? 1 : 0)
    );
  };
  // (words nobody could read on their own background mean the label belongs to something else, like a chat bubble's icon)
  const legible = (x: (typeof buttons)[number]) => !x.fill || !x.b.styles.color || contrast(over(x.b.styles.color, over(x.fill, x.b.onCanvas || canvas)), over(x.fill, x.b.onCanvas || canvas)) >= 1.5;
  const prim = buttons.filter((x) => x.filled && solid(x) && x.big && !control(x.b) && !consent(x.b) && legible(x)).sort((a, b) => primScore(b) - primScore(a) || b.b.height - a.b.height)[0];
  const order: { x: (typeof buttons)[number]; name: string }[] = [];
  if (prim) order.push({ x: prim, name: "Primary button" });
  let sec = 0, outl = 0, ghost = 0, small = 0;
  const ps = prim?.b.styles;
  for (const x of buttons) {
    if (x === prim) continue;
    if (ps && x.b.styles.background === ps.background && x.b.styles["background-image"] === ps["background-image"] && x.b.styles.color === ps.color && x.b.height < (prim as (typeof buttons)[number]).b.height) order.push({ x, name: "Primary button, small" });
    else if (x.big && x.filled) order.push({ x, name: sec++ ? `Secondary button ${sec}` : "Secondary button" });
    else if (x.big && x.outlined) order.push({ x, name: outl++ ? `Outline button ${outl}` : "Outline button" });
    else if (x.big) order.push({ x, name: ghost++ ? `Ghost button ${ghost}` : "Ghost button" });
    else order.push({ x, name: small++ ? `Small button ${small}` : "Small button" });
  }
  const rank = (n: string) => (n === "Primary button" ? 0 : /^Primary/.test(n) ? 1 : /^Secondary/.test(n) ? 2 : /^Outline/.test(n) ? 3 : /^Ghost/.test(n) ? 4 : 5);
  order.sort((a, b) => rank(a.name) - rank(b.name));
  order.slice(0, compact ? 3 : 5).forEach((o, i) => out.push(make(o.x.b, `button-${i + 1}`, o.name)));
  const several = (kind: ComponentSample["kind"], one: string, cap: number) =>
    list
      .filter((c) => c.kind === kind)
      .slice(0, cap)
      .forEach((c, i) => out.push(make(c, `${kind}-${i + 1}`, i ? `${one} ${i + 1}` : one)));
  several("input", "Text input", compact ? 1 : 2);
  several("card", "Card", compact ? 2 : 3);
  several("badge", "Badge", compact ? 2 : 3);
  several("nav", "Navigation bar", 1);
  several("link", "Inline link", 1);
  several("footer", "Footer", 1);
  return out;
}

// ── rules and prompts, from the data alone ───────────────────────────────────

function buildRules(m: DesignModel, body: ModelStep | null): { do: string[]; dont: string[] } {
  const dos: string[] = [];
  const donts: string[] = [];
  const canvas = m.colors.find((c) => c.token === "--color-bg");
  const share = canvas?.uses.find((u) => u.endsWith("of the page"));
  if (canvas) dos.push(`Build on ${canvas.value} (\`--color-bg\`) as the page background${share ? `; it covers ${share.replace(" of the page", "")} of the page` : ""}.`);
  const primaryFont = m.fonts[0];
  if (body && primaryFont) dos.push(`Set body text in ${body.family} ${body.size}px at weight ${body.weight}${body.lh ? `, line height ${body.lh}` : ""}${body.color ? `, colour ${body.color}` : ""}.`);
  const display = m.steps.find((s) => s.size >= 40 && s.em < -0.008);
  if (display) dos.push(`Tighten large headings: ${display.em}em letter spacing at ${display.size}px (weight ${display.weight}).`);
  if (primaryFont?.features) dos.push(`Turn on the font features the site uses: \`font-feature-settings: ${primaryFont.features}\`.`);
  const primary = m.components.find((c) => c.id === "button-1");
  if (primary) {
    const s = primary.sample.styles;
    dos.push(`Make the main call to action ${s.background ? `a ${s.background} button` : "a button"}${s.color ? ` with ${s.color} text` : ""}${s["border-radius"] ? `, ${s["border-radius"] === "9999px" ? "fully rounded (9999px)" : `${s["border-radius"]} corners`}` : ""}${s.padding ? `, padding ${s.padding}` : ""}.`);
  }
  if (m.radii.byElement.length) dos.push(`Keep corners to the measured set: ${m.radii.byElement.map((r) => `${r.element} ${r.value}`).join(", ")}.`);
  if (m.spacing.base) dos.push(`Space in steps of ${m.spacing.base}px; the most used steps are ${m.spacing.scale.filter((n) => n % (m.spacing.base || 1) === 0).slice(0, 8).join(", ")}px.`);
  if (m.motion.durations.length) dos.push(`Keep transitions quick: ${m.motion.durations.slice(0, 2).join(" or ")}${m.motion.easings[0] ? ` with ${m.motion.easings[0]}` : ""}.`);

  const weights = [...new Set(m.steps.map((s) => s.weight))];
  const heaviest = Math.max(0, ...weights);
  if (heaviest && heaviest <= 600) donts.push(`Don't use bold (700 or more): the heaviest weight on the page is ${heaviest}.`);
  if (m.fonts.length && m.fonts.length <= 2) donts.push(`Don't add another typeface: the page uses only ${m.fonts.map((f) => f.family).join(" and ")}.`);
  const cards = m.components.filter((c) => c.kind === "card");
  if (cards.length && cards.every((c) => !c.sample.styles["box-shadow"]) && cards.some((c) => c.sample.styles.border)) donts.push("Don't lift cards with drop shadows: cards here are drawn with a border.");
  const accents = m.colors.filter((c) => c.group === "accent");
  const textAccent = m.steps.some((s) => s.color && accents.some((a) => a.value === s.color));
  if (accents.length && !textAccent && body) donts.push("Don't set paragraphs in accent colours: all running text on the page is neutral.");
  if (!accents.length) donts.push("Don't add a brand colour the page doesn't have: it is built from neutrals alone.");
  if (m.gradients.length === 0) donts.push("Don't add gradients: the page uses none.");
  if (m.shadows.length === 0) donts.push("Don't add shadows: the page uses none.");
  donts.push("Don't pick colours, sizes or corners that aren't in this file: every value here was measured from the live page.");
  return { do: dos, dont: donts };
}

function buildPrompts(m: DesignModel, body: ModelStep | null): string[] {
  const out: string[] = [];
  const bg = m.canvas;
  const display = m.steps.find((s) => s.role === "display") || m.steps.find((s) => /^heading/.test(s.role));
  if (display) {
    out.push(`**Hero heading:** on ${bg}, ${display.family} ${display.size}px, weight ${display.weight}${display.lh ? `, line height ${display.lh}` : ""}${display.em ? `, letter spacing ${display.em}em` : ""}${display.color ? `, colour ${display.color}` : ""}.${body ? ` Below it, body text ${body.size}px weight ${body.weight}${body.color ? ` in ${body.color}` : ""}.` : ""}`);
  }
  const spec = (c: ModelComponent, keys: string[]) => c.css.filter(([k]) => keys.includes(k)).map(([k, v]) => `${k} ${v}`).join(", ");
  for (const c of m.components) {
    if (out.length >= 6) break;
    if (c.id === "button-1") out.push(`**${c.name}:** ${spec(c, ["background", "background-image", "color", "border", "border-radius", "padding", "height", "font-size", "font-weight", "letter-spacing", "box-shadow"])}.${c.hover ? ` On hover: ${c.hover.map(([k, v]) => `${k} ${v}`).join(", ")}.` : ""}`);
    else if (c.id === "card-1") out.push(`**${c.name}:** ${spec(c, ["background", "border", "border-radius", "padding", "box-shadow", "backdrop-filter"])}.${c.hover ? ` On hover: ${c.hover.map(([k, v]) => `${k} ${v}`).join(", ")}.` : ""}`);
    else if (c.id === "nav-1") out.push(`**${c.name}:** ${spec(c, ["background", "background-image", "border", "height", "backdrop-filter", "position"])}; links ${c.sample.styles["link-font-size"] || ""} weight ${c.sample.styles["link-font-weight"] || ""}${c.sample.styles["link-color"] ? ` in ${c.sample.styles["link-color"]}` : ""}${c.sample.styles["link-gap"] ? `, ${c.sample.styles["link-gap"]} apart` : ""}.`);
    else if (c.id === "input-1") out.push(`**${c.name}:** ${spec(c, ["background", "color", "border", "border-radius", "padding", "height", "font-size", "placeholder"])}.${c.focus ? ` On focus: ${c.focus.map(([k, v]) => `${k} ${v}`).join(", ")}.` : ""}`);
    else if (c.id === "badge-1") out.push(`**${c.name}:** ${spec(c, ["background", "color", "border", "border-radius", "padding", "font-size", "font-weight", "text-transform", "letter-spacing"])}.`);
  }
  return out;
}

// ── the AI write-up, merged in ───────────────────────────────────────────────

/** Puts a checked write-up (names, roles, notes, prose) on the model. Values never change: only words. */
export function applyWriteUp(m: DesignModel, e: Enrichment | null): DesignModel {
  if (!e) return m;
  const byValue = new Map((e.colors || []).map((c) => [String(c.value || "").toLowerCase(), c]));
  for (const c of m.colors) {
    const w = byValue.get(c.value) || c.merged.map((v) => byValue.get(v)).find(Boolean);
    if (w?.name) c.name = w.name;
    if (w?.role) c.role = w.role;
  }
  for (const f of m.fonts) {
    const w = (e.fonts || []).find((x) => x.family === f.family);
    if (w?.role) f.role = w.role;
    if (w?.substitutes?.length) f.substitutes = [...new Set([...w.substitutes])].slice(0, 4);
  }
  for (const c of m.components) {
    const w = (e.components || []).find((x) => x.id === c.id);
    if (w?.name) c.name = w.name;
    if (w?.note) c.note = w.note;
  }
  if (e.do?.length) m.rules.do = [...e.do, ...m.rules.do.filter((d) => !e.do.includes(d))].slice(0, 12);
  if (e.dont?.length) m.rules.dont = [...e.dont, ...m.rules.dont.filter((d) => !e.dont.includes(d))].slice(0, 12);
  m.write = { theme: e.theme, overview: e.overview, layout: e.layout, imagery: e.imagery, elevation: e.elevation, motion: e.motion };
  return m;
}
