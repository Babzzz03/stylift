// Brand Kit: a page in your own colours, fonts and logo.
//
// The captured page is never rewritten. A project keeps which kit it uses and how the page's colours and fonts map
// to it (BrandUse), and that is applied on the way out: to the artboards, the preview and every export. Switch it off
// and everything is exactly as it was captured.
//
// Colours work by family. A page has far more colours than a brand (tints, hovers, gradient stops, shadows), so they
// are grouped by hue. The family's main colour becomes the brand's, exactly, and its other shades keep their place
// around it (in OKLCH, so steps look even). Greys and inks can follow the brand's text and background colours instead.
import { ID_ATTR } from "./model";

export interface BrandFont {
  family: string;
  /** its @font-face rules (Google Fonts, or an uploaded file as a data: URL); "" for a font the visitor already has */
  css: string;
}
export interface BrandLogo {
  src: string; // data: URL
  w: number;
  h: number;
}
export interface BrandKit {
  id: string;
  name: string;
  primary: string;
  second?: string;
  accent?: string;
  /** both set: the page's inks and backgrounds can follow them */
  text?: string;
  background?: string;
  heading?: BrandFont;
  body?: BrandFont;
  logo?: BrandLogo;
  /** the logo for dark backgrounds (else `logo` is used there too) */
  logoOnDark?: BrandLogo;
  updatedAt: number;
}
export type BrandSlot = "primary" | "second" | "accent" | "keep";
export interface LogoSpot {
  id: string;
  h: number; // how tall the site's own logo is, px
  dark: boolean; // on a dark background
}
/** What one page needs besides the shared maps (all by layer id). */
export interface BrandPage {
  /** text the new colours would have made hard to read → the colour that keeps it readable */
  fixes: Record<string, string>;
  /** big text that isn't a heading element: set in the heading font */
  big: string[];
  logos: LogoSpot[];
  /** the page never sets these: it relies on the browser's own white background / black text */
  plain?: { ground: boolean; ink: boolean };
}
export interface BrandUse {
  /** a copy, so a project (and its exports) never changes because the saved kit did */
  kit: BrandKit;
  on: boolean;
  /** family id → the brand colour it takes */
  picks: Record<string, BrandSlot>;
  neutrals: boolean;
  fonts: { heading: boolean; body: boolean };
  logo: boolean;
  /** "r,g,b" → "r,g,b", every colour that changes (shadows keep their greys, so those are apart) */
  colors: Record<string, string>;
  greys: Record<string, string>;
  /** the page's font family (lower case) → which brand font takes its place */
  families: Record<string, "heading" | "body">;
  pages: Record<number, BrandPage>;
}

// ── colour: reading, writing, OKLCH ───────────────────────────────────────────
export type RGB = [number, number, number];
export interface Color {
  rgb: RGB;
  a: number;
}
export interface LCH {
  l: number;
  c: number;
  h: number;
}
const NAMED: Record<string, string> = Object.fromEntries(
  "aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 black 000000 blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 green 008000 greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 lightsalmon ffa07a lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc mediumvioletred c71585 midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f pink ffc0cb plum dda0dd powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32"
    .split(" ")
    .reduce<[string, string][]>((a, w, i, all) => (i % 2 ? a : [...a, [w, all[i + 1]]]), []),
);
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const byte = (v: number) => Math.round(clamp01(v) * 255);
/** "50%" of `of`, "none", "120deg", "0.5turn"… → a number */
function num(s: string, of = 1): number {
  if (s === "none") return 0;
  const v = parseFloat(s);
  if (/%$/.test(s)) return (v / 100) * of;
  if (/turn$/.test(s)) return v * 360;
  if (/grad$/.test(s)) return v * 0.9;
  if (/rad$/.test(s)) return (v * 180) / Math.PI;
  return v;
}
function hslToRgb(h: number, s: number, l: number): RGB {
  const f = (n: number) => {
    const k = (n + (((h % 360) + 360) % 360) / 30) % 12;
    return byte(l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return [f(0), f(8), f(4)];
}
function rgbToHsl([r, g, b]: RGB): [number, number, number] {
  const R = r / 255, G = g / 255, B = b / 255;
  const max = Math.max(R, G, B), min = Math.min(R, G, B), d = max - min, l = (max + min) / 2;
  if (!d) return [0, 0, l];
  const h = max === R ? ((G - B) / d) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return [(h * 60 + 360) % 360, d / (1 - Math.abs(2 * l - 1)), l];
}
/** A CSS colour → sRGB and alpha. null for anything that isn't a plain colour (var(), calc(), currentColor…). */
export function parseColor(src: string): Color | null {
  const s = src.trim().toLowerCase();
  if (s[0] === "#") {
    const h = s.slice(1);
    if (!/^([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(h)) return null;
    const x = h.length < 6 ? h.replace(/./g, "$&$&") : h;
    const at = (i: number) => parseInt(x.slice(i, i + 2), 16);
    return { rgb: [at(0), at(2), at(4)], a: x.length === 8 ? at(6) / 255 : 1 };
  }
  if (NAMED[s]) return parseColor("#" + NAMED[s]);
  const m = /^(rgba?|hsla?|hwb|oklch|oklab|color)\(\s*([^()]*?)\s*\)$/.exec(s);
  if (!m || /\bfrom\b|var|calc/.test(m[2])) return null;
  const parts = m[2].split(/[\s,/]+/).filter(Boolean);
  const fn = m[1];
  if (fn === "color") {
    if (parts.shift() !== "srgb") return null;
  }
  if (parts.length < 3 || parts.length > 4 || !parts.every((p) => p === "none" || /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?(%|deg|turn|rad|grad)?$/.test(p))) return null;
  const a = parts[3] === undefined ? 1 : clamp01(num(parts[3]));
  const [x, y, z] = parts;
  if (fn === "rgb" || fn === "rgba") return { rgb: [x, y, z].map((v) => byte(num(v, 255) / 255)) as RGB, a };
  if (fn === "color") return { rgb: [x, y, z].map((v) => byte(num(v))) as RGB, a };
  if (fn === "hsl" || fn === "hsla") return { rgb: hslToRgb(num(x), clamp01(num(y) / (/%$/.test(y) ? 1 : 100)), clamp01(num(z) / (/%$/.test(z) ? 1 : 100))), a };
  if (fn === "hwb") {
    const w = clamp01(num(y)), b = clamp01(num(z));
    if (w + b >= 1) return { rgb: [byte(w / (w + b)), byte(w / (w + b)), byte(w / (w + b))], a };
    return { rgb: hslToRgb(num(x), 1, 0.5).map((v) => byte((v / 255) * (1 - w - b) + w)) as RGB, a };
  }
  const l = clamp01(num(x));
  if (fn === "oklab") {
    const A = num(y, 0.4), B = num(z, 0.4);
    return { rgb: fromLch({ l, c: Math.hypot(A, B), h: (Math.atan2(B, A) * 180) / Math.PI }), a };
  }
  return { rgb: fromLch({ l, c: Math.max(0, num(y, 0.4)), h: num(z) }), a };
}
export const hex = ([r, g, b]: RGB) => "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");
export const keyOf = (rgb: RGB) => rgb.join(",");
export const rgbOf = (key: string) => key.split(",").map(Number) as RGB;
const write = (rgb: RGB, a: number) => (a >= 1 ? hex(rgb) : `rgba(${rgb.join(", ")}, ${+a.toFixed(3)})`);

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const toGamma = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
export function toLch([r, g, b]: RGB): LCH {
  const R = toLinear(r / 255), G = toLinear(g / 255), B = toLinear(b / 255);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const Bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, c: Math.hypot(A, Bb), h: ((Math.atan2(Bb, A) * 180) / Math.PI + 360) % 360 };
}
/** OKLCH → sRGB. A colour the screen can't show loses colourfulness, never its lightness or hue. */
export function fromLch({ l, c, h }: LCH): RGB {
  const raw = (cc: number) => {
    const A = cc * Math.cos((h * Math.PI) / 180), B = cc * Math.sin((h * Math.PI) / 180);
    const L = (l + 0.3963377774 * A + 0.2158037573 * B) ** 3;
    const M = (l - 0.1055613458 * A - 0.0638541728 * B) ** 3;
    const S = (l - 0.0894841775 * A - 1.291485548 * B) ** 3;
    return [4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S, -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S, -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S];
  };
  const fits = (v: number[]) => v.every((x) => x >= -0.0005 && x <= 1.0005);
  let v = raw(c);
  if (!fits(v)) {
    let lo = 0, hi = c;
    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) / 2;
      if (fits(raw(mid))) lo = mid;
      else hi = mid;
    }
    v = raw(lo);
  }
  return v.map((x) => byte(toGamma(clamp01(x)))) as RGB;
}
const luminance = (rgb: RGB) => {
  const [r, g, b] = rgb.map((v) => toLinear(v / 255));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** WCAG contrast between two colours, 1 to 21. */
export function contrast(a: RGB, b: RGB): number {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

// ── CSS: only values are ever touched (never selectors, strings, url()s or comments) ──────────────
function skipString(s: string, i: number): number {
  const q = s[i++];
  while (i < s.length && s[i] !== q) i += s[i] === "\\" ? 2 : 1;
  return i + 1;
}
function skipParens(s: string, i: number): number {
  if (/url$/i.test(s.slice(Math.max(0, i - 3), i)) && !/^\(\s*["']/.test(s.slice(i, i + 8))) {
    // an unquoted url(…): everything up to its closing bracket, quotes and all
    while (i < s.length && s[i] !== ")") i += s[i] === "\\" ? 2 : 1;
    return i + 1;
  }
  for (let depth = 0; i < s.length; ) {
    const c = s[i];
    if (c === '"' || c === "'") i = skipString(s, i);
    else if (c === "\\") i += 2;
    else {
      i++;
      if (c === "(") depth++;
      else if (c === ")" && --depth === 0) return i;
    }
  }
  return i;
}
type Visit = (prop: string, value: string, block: string) => string;
const DECL = /^((?:\s|\/\*[\s\S]*?\*\/)*)([-\w]+)(\s*:)([\s\S]*)$/;
function visitDecl(seg: string, visit: Visit, block: string): string {
  const m = DECL.exec(seg);
  return m ? m[1] + m[2] + m[3] + visit(m[2].toLowerCase(), m[4], block) : seg;
}
/** Walk a stylesheet's declarations (nested rules and @media included), rewriting their values. */
export function mapCss(css: string, visit: Visit): string {
  let out = "", from = 0, i = 0;
  const blocks: string[] = [];
  while (i < css.length) {
    const c = css[i];
    if (c === "/" && css[i + 1] === "*") {
      const e = css.indexOf("*/", i + 2);
      i = e < 0 ? css.length : e + 2;
    } else if (c === '"' || c === "'") i = skipString(css, i);
    else if (c === "(") i = skipParens(css, i);
    else if (c === "\\") i += 2;
    else if (c === "{") {
      blocks.push(css.slice(from, i).replace(/\/\*[\s\S]*?\*\//g, "").trim());
      out += css.slice(from, ++i);
      from = i;
    } else if (c === ";" || c === "}") {
      const seg = css.slice(from, i);
      out += (blocks.length ? visitDecl(seg, visit, blocks[blocks.length - 1]) : seg) + c;
      if (c === "}") blocks.pop();
      from = ++i;
    } else i++;
  }
  return out + css.slice(from);
}
/** The same for a style="…" attribute's text. */
export const mapDecls = (decls: string, visit: Visit): string => mapCss(`x{${decls}}`, visit).slice(2, -1);

const COLOR_PROP = /color$|^background|^border|^outline|^fill$|^stroke$|shadow$|filter$|^mask|^column-rule|^text-decoration|^-webkit-text/;
const SHADOW_PROP = /shadow|filter$/;
const TOKEN =
  /url\(\s*(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|(?:[^)\\]|\\.)*)\s*\)|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|#[0-9a-f]{3,8}(?![\w-])|(?<![\w-])(?:rgba?|hsla?|hwb|oklch|oklab|color)\([^()]*\)|-{0,2}[a-z_][\w-]*/gi;
type Recolor = (c: Color, shadow: boolean) => Color | null;
/** Rewrite the colours in one declaration's value. */
function recolorValue(prop: string, value: string, f: Recolor, channels: Map<string, "rgb" | "hsl">): string {
  const shadow = SHADOW_PROP.test(prop);
  const custom = prop.startsWith("--");
  // --brand: 222 47% 11%, read elsewhere as hsl(var(--brand)): the bare numbers are the colour
  const kind = custom ? channels.get(prop) : undefined;
  if (kind) {
    const m = /^(\s*)(.*?)(\s*(?:!important)?\s*)$/s.exec(value)!;
    const c = parseColor(`${kind}(${m[2]})`);
    if (c) {
      const n = f(c, shadow);
      if (!n) return value;
      const sep = m[2].includes(",") ? ", " : " ";
      if (kind === "rgb") return m[1] + n.rgb.join(sep) + m[3];
      const [h, s, l] = rgbToHsl(n.rgb);
      return m[1] + [+h.toFixed(1), `${+(s * 100).toFixed(1)}%`, `${+(l * 100).toFixed(1)}%`].join(sep) + m[3];
    }
  }
  const names = custom ? !!NAMED[value.trim().toLowerCase()] : COLOR_PROP.test(prop);
  return value.replace(TOKEN, (t) => {
    if (/^url\(/i.test(t)) {
      // icons drawn in the stylesheet (data:image/svg+xml,…fill='%236e8bff'…)
      if (!/data:image\/svg\+xml/i.test(t) || /;base64/i.test(t)) return t;
      return t.replace(/%23([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![0-9a-f])/gi, (all, h: string) => {
        const c = parseColor("#" + h);
        const n = c && f(c, shadow);
        return n && n.a >= 1 ? "%23" + hex(n.rgb).slice(1) : all;
      });
    }
    if (t[0] === '"' || t[0] === "'" || (/^[a-z_-]/i.test(t) && !t.includes("(") && !(names && NAMED[t.toLowerCase()]))) return t;
    const c = parseColor(t);
    const n = c && f(c, shadow);
    return n ? write(n.rgb, n.a) : t;
  });
}

// ── HTML: stylesheets, style="…", SVG paint and theme colours ─────────────────
const decode = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
const encode = (s: string) => s.replace(/&/g, "&amp;").replace(/ /g, "&nbsp;").replace(/"/g, "&quot;");
const PARTS = /<!--[\s\S]*?-->|<script\b[\s\S]*?<\/script\s*>|(<style\b[^>]*>)([\s\S]*?)(<\/style\s*>)|<[a-z][^\s/>]*(?:\s+[^\s=>]+(?:="[^"]*")?)*\s*\/?>/gi;
const PAINT = /(\s(?:fill|stroke|stop-color|flood-color|lighting-color|color|bgcolor)=")([^"]*)"/gi;
/** StyleLift's own sheets (your edits, this brand) are never rewritten. */
const OWN = /data-stylelift|data-sl-editor/;
function mapHtml(html: string, css: (text: string) => string, decls: (text: string) => string, paint: (value: string) => string): string {
  return html.replace(PARTS, (all: string, open?: string, text?: string, close?: string) => {
    if (open !== undefined) return OWN.test(open) ? all : open + css(text || "") + close;
    if (all.startsWith("<!--") || /^<script/i.test(all)) return all;
    let tag = all;
    if (/\sstyle="/i.test(tag)) tag = tag.replace(/(\sstyle=")([^"]*)"/i, (_m, a: string, v: string) => `${a}${encode(decls(decode(v)))}"`);
    if (/\s(?:fill|stroke|stop-color|flood-color|lighting-color|color|bgcolor)="/i.test(tag)) tag = tag.replace(PAINT, (_m, a: string, v: string) => `${a}${paint(v)}"`);
    if (/^<meta\b/i.test(tag) && /theme-color/i.test(tag)) tag = tag.replace(/(\scontent=")([^"]*)"/i, (_m, a: string, v: string) => `${a}${paint(v)}"`);
    return tag;
  });
}
/** Custom properties used as bare channels: rgb(var(--x)), hsl(var(--x) / 50%). */
function channelVars(html: string): Map<string, "rgb" | "hsl"> {
  const out = new Map<string, "rgb" | "hsl">();
  for (const m of html.matchAll(/(rgb|hsl)a?\(\s*var\(\s*(--[\w-]+)/gi)) out.set(m[2].toLowerCase(), m[1].toLowerCase() as "rgb" | "hsl");
  return out;
}
function recolorHtml(html: string, f: Recolor, also: Visit = (_p, v) => v): string {
  const channels = channelVars(html);
  const visit: Visit = (p, v, b) => also(p, recolorValue(p, v, f, channels), b);
  return mapHtml(html, (t) => mapCss(t, visit), (t) => mapDecls(t, visit), (v) => recolorValue("fill", v, f, channels));
}
/** Every colour written in a page ("r,g,b") and how often. */
export function pageColors(html: string): Map<string, number> {
  const out = new Map<string, number>();
  recolorHtml(html, (c) => {
    if (c.a > 0.02) out.set(keyOf(c.rgb), (out.get(keyOf(c.rgb)) || 0) + 1);
    return null;
  });
  return out;
}

// ── families ──────────────────────────────────────────────────────────────────
export interface Family {
  id: string;
  name: string;
  /** its most used colour ("r,g,b"): the one that becomes the brand colour exactly */
  main: string;
  /** every colour in it, most used first */
  shades: string[];
  /** its share of all the page's colourful paint, 0 to 1 */
  share: number;
}
export interface Palette {
  families: Family[];
  /** greys, inks and off-whites */
  greys: string[];
  text: string;
  background: string;
}
const hueGap = (a: number, b: number) => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};
const HUES: [number, string][] = [[12, "Pink"], [45, "Red"], [78, "Orange"], [108, "Yellow"], [132, "Lime"], [160, "Green"], [196, "Teal"], [240, "Sky blue"], [280, "Blue"], [312, "Purple"], [361, "Pink"]];
const COLOURFUL = 0.05; // below this chroma a colour reads as a grey, an ink or an off-white
const TINT = 0.012; // …and below this it has no hue to speak of
/**
 * Group a page's colours. `weights` is how much each one shows ("r,g,b" → weight); `text` and `background` are the
 * page's main ink and ground, which always count as greys unless they are clearly colourful.
 */
export function readPalette(weights: Map<string, number>, text: string, background: string): Palette {
  const all = [...weights].map(([key, w]) => ({ key, w, lch: toLch(rgbOf(key)) })).sort((a, b) => b.w - a.w);
  const anchor = (k: string) => (k === text || k === background) && toLch(rgbOf(k)).c < 0.09;
  // dark shades of a tinted ink (a green-black frame beside green-black text) belong with the ink, not with a colour
  const ink = toLch(rgbOf(text));
  const inky = (x: LCH) => ink.c >= TINT && ink.c < 0.09 && x.l < 0.5 && x.c < 0.09 && hueGap(ink.h, x.h) < 25;
  const groups: { main: (typeof all)[number]; list: typeof all }[] = [];
  const pale: typeof all = [];
  const greys: string[] = [];
  for (const c of all) {
    if (anchor(c.key) || c.lch.c < TINT || inky(c.lch)) greys.push(c.key);
    else if (c.lch.c < COLOURFUL) pale.push(c);
    else {
      const near = groups.map((g) => ({ g, d: hueGap(g.main.lch.h, c.lch.h) })).sort((a, b) => a.d - b.d)[0];
      if (near && near.d <= 28) near.g.list.push(c);
      else groups.push({ main: c, list: [c] });
    }
  }
  // a pale tint follows the colour it's a tint of; a muted one (greenish small print) is a grey
  for (const c of pale) {
    const near = groups.map((g) => ({ g, d: hueGap(g.main.lch.h, c.lch.h) })).sort((a, b) => a.d - b.d)[0];
    if (near && near.d <= 18 && c.lch.l >= 0.8) near.g.list.push(c);
    else greys.push(c.key);
  }
  const weigh = (g: (typeof groups)[number]) => g.list.reduce((s, c) => s + (c.lch.c < COLOURFUL ? 0 : c.w), 0);
  const total = groups.reduce((s, g) => s + weigh(g), 0) || 1;
  const families = groups
    .map((g) => ({
      id: `h${Math.round(g.main.lch.h)}`,
      name: HUES.find(([to]) => g.main.lch.h < to)![1],
      main: g.main.key,
      shades: g.list.sort((a, b) => b.w - a.w).map((c) => c.key),
      share: weigh(g) / total,
    }))
    .sort((a, b) => b.share - a.share);
  const seen = new Map<string, number>();
  for (const f of families) {
    const n = (seen.get(f.name) || 0) + 1;
    seen.set(f.name, n);
    if (n > 1) f.name += ` ${n}`;
  }
  return { families, greys, text, background };
}
/** Which families to change by default: the ones a visitor notices, in order. The rest (a red for errors…) stay. */
export function suggestPicks(p: Palette, kit: BrandKit): Record<string, BrandSlot> {
  const slots = (["primary", "second", "accent"] as const).filter((s) => kit[s]);
  const out: Record<string, BrandSlot> = {};
  p.families.forEach((f, i) => (out[f.id] = i === 0 ? "primary" : f.share >= 0.08 && slots[i] ? slots[i] : "keep"));
  return out;
}
/** One shade of a family, moved to sit around the brand colour the way it sat around the family's main colour. */
export function moveShade(c: LCH, from: LCH, to: LCH): LCH {
  const moved = c.l >= from.l ? to.l + ((c.l - from.l) / Math.max(1e-6, 1 - from.l)) * (1 - to.l) : (c.l / Math.max(1e-6, from.l)) * to.l;
  // the paler a tint is next to the main colour, the more it keeps its own lightness: a nearly white card stays so
  // whatever the brand (a lime is almost as light as its tints, a navy isn't)
  const strength = Math.min(1, c.c / Math.max(0.02, from.c));
  const l = c.l > 0.8 ? c.l + (moved - c.l) * strength * strength : moved;
  let dh = ((c.h - from.h + 540) % 360) - 180;
  if (c.c < TINT) dh = 0;
  return { l: clamp01(l), c: c.c * Math.min(3, to.c / Math.max(0.02, from.c)), h: (to.h + dh * 0.6 + 360) % 360 };
}
/** Every colour that changes, worked out once when the brand is applied. */
export function brandMaps(p: Palette, kit: BrandKit, picks: Record<string, BrandSlot>, neutrals: boolean): Pick<BrandUse, "colors" | "greys"> {
  const colors: Record<string, string> = {};
  const greys: Record<string, string> = {};
  for (const f of p.families) {
    const slot = picks[f.id];
    const target = slot && slot !== "keep" ? parseColor(kit[slot] || kit.primary) : null;
    if (!target) continue;
    const from = toLch(rgbOf(f.main)), to = toLch(target.rgb);
    for (const s of f.shades) {
      const next = s === f.main ? target.rgb : fromLch(moveShade(toLch(rgbOf(s)), from, to));
      if (keyOf(next) !== s) colors[s] = keyOf(next);
    }
  }
  const text = kit.text && parseColor(kit.text), ground = kit.background && parseColor(kit.background);
  if (neutrals && text && ground) {
    const t0 = toLch(rgbOf(p.text)), g0 = toLch(rgbOf(p.background));
    const t1 = toLch(text.rgb), g1 = toLch(ground.rgb);
    if (Math.abs(t0.l - g0.l) > 0.2) {
      const ab = (x: LCH): [number, number] => [x.c * Math.cos((x.h * Math.PI) / 180), x.c * Math.sin((x.h * Math.PI) / 180)];
      const [ga, gb] = ab(g1), [ta, tb] = ab(t1);
      for (const k of p.greys) {
        // where it sits between the page's ground and its ink, 0 to 1 (a little beyond is fine: a white card on cream)
        const at = Math.max(-0.35, Math.min(1.25, (toLch(rgbOf(k)).l - g0.l) / (t0.l - g0.l)));
        const mix = clamp01(at);
        const A = ga + (ta - ga) * mix, B = gb + (tb - gb) * mix;
        const next = k === p.background ? ground.rgb : k === p.text ? text.rgb : fromLch({ l: clamp01(g1.l + (t1.l - g1.l) * at), c: Math.hypot(A, B), h: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360 });
        // small print that read well on the page's ground still does on the brand's (an ink lighter than the old one
        // would otherwise leave every grey between them a little too faint)
        const was = contrast(rgbOf(k), rgbOf(p.background)), now = contrast(next, ground.rgb);
        const limit = [4.5, 3].find((t) => was >= t);
        const kept = limit && now < limit ? nudge(next, [ground.rgb], limit)?.rgb || next : next;
        if (keyOf(kept) !== k) greys[k] = keyOf(kept);
      }
    }
  }
  return { colors, greys };
}
/** Contrast where it's hardest to read: on the worst of the colours behind (a gradient has several). */
export const worstContrast = (c: RGB, grounds: RGB[]) => Math.min(21, ...grounds.map((g) => contrast(c, g)));
/** The same colour, only as much lighter or darker as it takes to read on all of `grounds` (null: it never does). */
export function nudge(c: RGB, grounds: RGB[], need: number): { rgb: RGB; by: number } | null {
  const from = toLch(c);
  let best: { rgb: RGB; by: number } | null = null;
  for (const dir of [-1, 1]) {
    for (let by = 0.01; by < (best?.by ?? 1); by += 0.01) {
      const l = from.l + dir * by;
      if (l < 0 || l > 1) break;
      const rgb = fromLch({ ...from, l });
      if (worstContrast(rgb, grounds) >= need) best = { rgb, by };
    }
  }
  return best;
}
/** The colour that keeps text readable on all of `grounds`: one of the brand's own when it can be, else black or white. */
export function readableOn(grounds: RGB[], kit: BrandKit, need: number, current?: RGB): RGB {
  // close already: keep its own colour (a softer secondary text stays softer)
  const near = current && nudge(current, grounds, need);
  if (near && near.by <= 0.2) return near.rgb;
  const own = [kit.text, kit.background].map((c) => c && parseColor(c)?.rgb).filter((c): c is RGB => !!c);
  const good = own.map((c) => ({ c, r: worstContrast(c, grounds) })).filter((x) => x.r >= need).sort((a, b) => b.r - a.r)[0];
  if (good) return good.c;
  const white: RGB = [255, 255, 255], black: RGB = [17, 17, 17];
  return worstContrast(white, grounds) >= worstContrast(black, grounds) ? white : black;
}

// ── fonts ─────────────────────────────────────────────────────────────────────
const bare = (f: string) => f.trim().replace(/^["']|["']$/g, "").trim();
/** The first family of a font-family list, as written. */
export const firstFamily = (list: string) => bare((/^\s*("[^"]*"|'[^']*'|[^,]*)/.exec(list) || ["", ""])[1]);
/** "__Inter_Fallback_a1b2c3" → "Inter": a font's name as people know it. */
export const prettyFamily = (f: string) => bare(f).replace(/^__/, "").replace(/_(Fallback_)?[0-9a-f]{6}$/i, "").replace(/_/g, " ").replace(/ (Placeholder|Fallback)$/i, "") || f;
const GENERIC = /\b(serif|sans-serif|monospace|cursive|system-ui|ui-sans-serif|ui-serif|ui-monospace)\b/i;
/** Rewrites the families in font-family, font and font variables. Built once per page (it sees every declaration). */
function fontSwap(use: BrandUse): Visit {
  const roles = Object.entries(use.families).filter(([, role]) => use.kit[role] && use.fonts[role]);
  if (!roles.length) return (_p, v) => v;
  // all at once, so two fonts can trade places; longest first ("Inter Tight" before "Inter")
  const names = roles.map(([f]) => f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).sort((a, b) => b.length - a.length);
  const re = new RegExp(`(^|,\\s*|\\s)(["']?)(${names.join("|")})\\2(?=\\s*(?:,|!|$))`, "gi");
  return (prop, value, block) => {
    if (/^@font-face/i.test(block)) return value; // a font's own name
    if (prop !== "font-family" && prop !== "font" && !(prop.startsWith("--") && (GENERIC.test(value) || use.families[bare(value).toLowerCase()]))) return value;
    return value.replace(re, (_m, lead: string, _q: string, name: string) => `${lead}"${use.kit[use.families[name.toLowerCase()]]!.family.replace(/"/g, "")}"`);
  };
}
/** Keep only the @font-face rules that cover characters the site uses (a Google family can ship a hundred files). */
export function neededFaces(css: string, chars: Set<number>): string {
  return css.replace(/(?:\/\*[^*]*\*\/\s*)?@font-face\s*\{[^}]*\}\s*/g, (rule) => {
    const r = /unicode-range:\s*([^;}]+)/i.exec(rule);
    if (!r) return rule;
    const ranges = r[1].split(",").map((x) => {
      const m = /U\+([0-9a-f?]+)(?:-([0-9a-f]+))?/i.exec(x.trim());
      return m ? [parseInt(m[1].replace(/\?/g, "0"), 16), parseInt(m[2] || m[1].replace(/\?/g, "f"), 16)] : [1, 0];
    });
    for (const c of chars) if (ranges.some(([a, b]) => c >= a && c <= b)) return rule;
    return "";
  });
}

// ── the logo ──────────────────────────────────────────────────────────────────
const LOGO = /(^|[^a-z])(logo|logotype|wordmark|brand(mark|name)?)([^a-z]|$)/i;
const PARTNERS = /(^|[^a-z])(logos|partners?|clients?|customers?|trusted|sponsors?|press|marquee)([^a-z]|$)/i;
const says = (el: Element) => ["class", "id", "aria-label", "alt", "data-framer-name", "data-name", "data-layer", "title"].map((a) => el.getAttribute(a) || "").join(" ");
/** The site's own logos (header and footer; never partners' logos, or an icon in a button): the layers to swap. */
export function findLogos(doc: Document, pageUrl = ""): Element[] {
  const out: Element[] = [];
  const inBar = (el: Element) => !!el.closest("header, nav, footer, [role='banner'], [role='contentinfo']");
  const base = pageUrl || "https://this.site/";
  /** Does its link go to the site's home page? (null: it isn't in a link) */
  const home = (el: Element): boolean | null => {
    const href = el.closest("a[href]")?.getAttribute("href");
    if (href == null) return null;
    try {
      const to = new URL(href, base);
      const same = to.host.replace(/^www\./, "") === new URL(base).host.replace(/^www\./, "");
      // "/", "/en", "/home", "index.html"; without the page's address, any site's front page
      return (same || !pageUrl) && (/^\/([a-z]{2}([-_][a-z]{2})?|home|index(\.html?)?)?\/?$/i.test(to.pathname) || (same && to.pathname === new URL(base).pathname && /^#?$/.test(href)));
    } catch {
      return false;
    }
  };
  for (const el of Array.from(doc.body?.querySelectorAll(`[${ID_ATTR}]`) || [])) {
    if (out.some((o) => o.contains(el))) continue;
    const tag = el.localName;
    const picture = tag === "img" || tag === "svg" || tag === "picture";
    const named = LOGO.test(says(el)) || (tag === "img" && LOGO.test((el.getAttribute("src") || "").split("/").pop()!.slice(0, 80)));
    if (!inBar(el) || /^(header|nav|footer|ul|section|main|body)$/.test(tag)) continue;
    if (el.closest("button, [role='button']") || home(el) === false) continue;
    let up: Element | null = el;
    for (let i = 0; i < 4 && up; i++, up = up.parentElement) if (PARTNERS.test(says(up))) break;
    if (up && PARTNERS.test(says(up))) continue;
    const small = (el.textContent || "").trim().length <= 28 && el.querySelectorAll("a, button, li").length <= 1 && !el.querySelector("header, nav, ul, form, input");
    // named as one (an image, an icon, or a small box holding a mark and the name)…
    if (named && small) out.push(el);
    // …or a picture that links home, inside the header or footer
    else if (picture && home(el) === true && !out.some((o) => o.closest("header, nav, footer") === el.closest("header, nav, footer"))) out.push(el);
  }
  return out;
}
/** Put the brand's logo in place of the site's (in `doc`, a copy). Layer ids stay, so Studio still knows them. */
export function placeLogos(doc: Document, use: BrandUse, page: number): number {
  let n = 0;
  if (!use.logo || !use.kit.logo) return 0;
  for (const spot of use.pages[page]?.logos || []) {
    const el = doc.querySelector(`[${ID_ATTR}="${spot.id}"]`);
    if (!el) continue;
    const logo = (spot.dark && use.kit.logoOnDark) || use.kit.logo;
    const img = doc.createElement("img");
    img.setAttribute("src", logo.src);
    img.setAttribute("alt", use.kit.name || "Logo");
    const width = Math.round((spot.h * logo.w) / Math.max(1, logo.h));
    img.setAttribute("style", `display:block;height:${spot.h}px;width:${width}px;max-width:100%;object-fit:contain;object-position:left center`);
    if (/^(img|svg|picture)$/.test(el.localName)) {
      img.setAttribute(ID_ATTR, spot.id);
      el.replaceWith(img);
    } else el.replaceChildren(img);
    n++;
  }
  return n;
}

// ── applying it ───────────────────────────────────────────────────────────────
/** Layer ids a page's brand styles point at (an export keeps ids only where something needs them). */
export function brandIds(use: BrandUse | undefined, page: number): string[] {
  const p = use?.on ? use.pages[page] : undefined;
  return p ? [...Object.keys(p.fixes), ...(p.big || [])] : [];
}
/** The brand's own sheet: its fonts, headings in the heading font, and the readability fixes. */
export function brandCss(use: BrandUse, page: number): string {
  const { kit } = use;
  const p = use.pages[page];
  const out: string[] = [];
  const used = [use.fonts.heading && kit.heading, use.fonts.body && kit.body].filter((f): f is BrandFont => !!f);
  for (const css of new Set(used.map((f) => f.css).filter(Boolean))) out.push(css.trim());
  // (:where() weighs nothing, so anything the page does set still wins)
  const ground = p?.plain?.ground && use.greys["255,255,255"], ink = p?.plain?.ink && use.greys["0,0,0"];
  if (ground || ink) out.push(`:where(html) {${ground ? ` background-color: ${hex(rgbOf(ground))};` : ""}${ink ? ` color: ${hex(rgbOf(ink))};` : ""} }`);
  if (use.fonts.heading && kit.heading) {
    const sel = ["h1", "h2", "h3", "h4"];
    const inner = `:where(${sel.join(", ")}) :where(span, strong, b, em, i, a, div):not([class*="icon"], [class*="fa-"], [class*="material"])`;
    const big = (p?.big || []).map((id) => `[${ID_ATTR}="${id}"]`);
    out.push(`${[...sel, inner, ...big].join(", ")} { font-family: "${kit.heading.family.replace(/"/g, "")}", ${/mono/i.test(kit.heading.family) ? "monospace" : "sans-serif"} !important; }`);
  }
  for (const [id, color] of Object.entries(p?.fixes || {})) out.push(`[${ID_ATTR}="${id}"] { color: ${color} !important; }`);
  return out.join("\n");
}
/** Any HTML in the brand's colours and fonts (a whole page, or one layer's code for Inspect). */
export function inBrand(html: string, use: BrandUse): string {
  const swap: Recolor = (c, shadow) => {
    const k = keyOf(c.rgb);
    const to = use.colors[k] || (shadow ? undefined : use.greys[k]);
    return to ? { rgb: rgbOf(to), a: c.a } : null;
  };
  return recolorHtml(html, swap, fontSwap(use));
}
/** A page (its HTML as text) in the brand. Your own edits' sheet is left alone and stays last, so it still wins. */
export function applyBrand(html: string, use: BrandUse, page: number): string {
  const out = inBrand(html, use);
  const css = brandCss(use, page);
  if (!css) return out;
  const sheet = `<style data-stylelift="brand">\n${css.replace(/<\/style/gi, "<\\/style")}\n</style>`;
  const at = out.indexOf('<style data-stylelift="studio-edits"');
  const end = at >= 0 ? at : out.search(/<\/head\s*>/i);
  return end < 0 ? sheet + out : out.slice(0, end) + sheet + out.slice(end);
}
