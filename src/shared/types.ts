// ── Deterministic token shapes (produced entirely by the page extractor) ──────
// CRITICAL CONTRACT: every VALUE in here is measured from the rendered page.
// The DeepSeek polish layer may only attach NAMES / ROLES / DESCRIPTIONS — never
// invent or alter a value.

export interface TokenMeta {
  url: string;
  title: string;
  siteName?: string; // the name the site gives itself (og:site_name)
  extractedAt: string;
}

export interface ColorToken {
  value: string; // normalized lowercase hex, e.g. "#fdfcfc" or "#fdfcfc80" (with alpha)
  cssVar: string | null; // matched :root custom property name, if any
  count: number;
  usedOn: Record<string, number>; // property -> count, e.g. { "background-color": 800, "fill": 0 }
  sampleSelectors: string[]; // up to a few representative selectors
  area?: number; // share of the page this colour paints as a visible background (0–1), what shows, not what's declared
  chars?: number; // visible characters of text set in this colour
}

export interface FontFamilyToken {
  family: string;
  count: number;
  weights: number[];
  sizes: string[];
  likelyRole: "display" | "body" | "mono" | "ui";
  chars?: number; // visible characters set in it
  stack?: string; // the font-family list as the page writes it (its fallbacks)
  features?: string; // font-feature-settings it is set with most, when not "normal"
}

export interface TypeScaleStep {
  size: string;
  weight: number;
  lineHeight: string;
  letterSpacing: string;
  family: string;
  count: number;
  chars?: number; // visible characters in this exact style
  tags?: Record<string, number>; // which elements carry it (h1, p, a, button…), by characters
  color?: string; // the colour it's set in most
  transform?: string; // text-transform, when not "none"
}

// ── what a page shows, beyond its tokens (all measured; optional so older captures still render) ──

export interface PageFacts {
  canvas: string; // the colour behind most of the page
  theme: "light" | "dark";
  viewport: { width: number; height: number };
  height: number; // the page's full height in px
  lang?: string;
  description?: string; // the page's own meta description
  generator?: string; // meta generator (Framer, Webflow, WordPress…)
  fontSources?: string[]; // Google Fonts, Adobe Fonts, self-hosted…
}

export interface ComponentSample {
  kind: "button" | "input" | "card" | "nav" | "badge" | "link" | "footer";
  count: number; // how many on the page share this exact look
  selector: string;
  label?: string; // its visible words, short (buttons, badges, links)
  width: number;
  height: number;
  styles: Record<string, string>; // computed CSS, colours as hex
  hover?: Record<string, string>; // what its :hover rules change
  focus?: Record<string, string>; // what its :focus rules change
  onCanvas?: string; // the colour behind it
  top?: number; // page y of the first one, in px
}

export interface LayoutFacts {
  maxWidths: CountedValue[]; // max-width of wide content containers
  contentWidths: CountedValue[]; // rendered width of centred containers
  sectionPadding: CountedValue[]; // top/bottom padding of full-width sections
  gaps: CountedValue[]; // flex/grid gaps
  columns: CountedValue[]; // grid column counts ("3")
  sections: number; // full-width sections down the page
}

export interface MotionFacts {
  durations: CountedValue[]; // transition durations ("200ms")
  easings: CountedValue[];
  properties: CountedValue[]; // what transitions animate
  animations: CountedValue[]; // "name 2s linear infinite"
  keyframes: number;
  libraries: string[]; // GSAP, Lenis, Framer Motion…
  smoothScroll: boolean;
  reducedMotion: boolean; // has prefers-reduced-motion rules
}

export interface ImageryFacts {
  images: number;
  largeImages: number; // half the screen wide or more
  avatars: number; // small round pictures
  logoRows: number; // rows of four or more small logos
  icons: number; // svgs up to 32px
  illustrations: number; // svgs wider than 120px
  videos: number;
  canvases: number; // WebGL / drawn graphics
  backgroundPhotos: number; // big url() backgrounds
  grayscale: number; // pictures shown in grey
  radii: CountedValue[]; // corners on pictures
}

export interface FontFace {
  family: string;
  weight: number | string;
  style: string;
  format: string;
  src: string;
}

export interface Typography {
  families: FontFamilyToken[];
  scale: TypeScaleStep[];
  fontFaces: FontFace[];
}

export interface CountedValue {
  value: string;
  count: number;
}

export interface ShadowToken {
  value: string;
  blur: number;
  spread: number;
  opacity: number;
  count: number;
  selectors?: string[];
}

export interface AssetEntry {
  url: string;
  type: string; // file extension or, for inline assets, the mime subtype (png/webp/…)
  inline?: boolean; // true for data: URIs (embedded base64)
  bytes?: number; // decoded size for inline assets, when known
}

export interface Assets {
  fonts: AssetEntry[];
  images: AssetEntry[];
  videos: AssetEntry[];
  models: AssetEntry[];
}

export interface DesignTokens {
  meta: TokenMeta;
  colors: ColorToken[];
  cssVariables: Record<string, string>;
  typography: Typography;
  radii: CountedValue[];
  shadows: ShadowToken[];
  spacing: CountedValue[];
  assets: Assets;
  page?: PageFacts;
  components?: ComponentSample[];
  layout?: LayoutFacts;
  motion?: MotionFacts;
  imagery?: ImageryFacts;
  gradients?: CountedValue[];
  borders?: CountedValue[];
}

// ── DeepSeek enrichment shapes (names / roles / guidance only) ────────────────

export interface ColorEnrichment {
  value: string; // must echo back one of the measured color values
  name: string; // evocative token name
  role: string; // grounded role description
}

export interface FontEnrichment {
  family: string;
  role: string;
  substitutes: string[]; // open-source substitute fonts
}

export interface Enrichment {
  theme: string; // one-line poetic tagline
  colors: ColorEnrichment[];
  fonts: FontEnrichment[];
  do: string[];
  dont: string[];
  // the longer write-up (design-ai.ts): every colour and size in it is checked against what was measured
  overview?: string;
  components?: { id: string; name?: string; note: string }[];
  layout?: string;
  imagery?: string;
  elevation?: string;
  motion?: string;
  dropped?: number; // sentences taken out because they named a value the page doesn't use
}

// ── Component inspection (deterministic subtree analysis) ─────────────────────
// Point at one section/card and reverse-engineer how it's built. Same contract:
// structure and CSS VALUES come from the page; DeepSeek only explains and guides.

export interface ComponentRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AnimationInfo {
  selector: string; // where the animation runs, within the subtree
  name: string;
  duration: string;
  timingFunction: string;
  iterationCount: string;
  delay: string;
  direction: string;
  fillMode: string;
  source: "css" | "script" | "hover"; // CSS @keyframes, JS/WAAPI, or a :hover rule
}

export interface TransitionInfo {
  selector: string;
  property: string;
  duration: string;
  timingFunction: string;
  delay: string;
}

export interface TriggerRule {
  selectorText: string; // e.g. ".card:hover" — what state drives a change
  css: string; // the declarations inside that rule
}

export interface KeyframesBlock {
  name: string;
  css: string; // verbatim @keyframes block from the stylesheet
}

export interface StyleDigest {
  selector: string;
  label: string;
  styles: Record<string, string>; // curated, denoised computed styles
}

export interface ComponentTokens {
  colors: string[];
  fonts: string[];
  radii: string[];
  shadows: string[];
  gradients: string[];
  spacing: string[];
}

export interface ComponentBlueprint {
  label: string;
  selector: string;
  rect: ComponentRect;
  nodeCount: number;
  html: string; // cleaned outerHTML of the section
  techniques: string[]; // deterministically detected architecture techniques
  animations: AnimationInfo[];
  transitions: TransitionInfo[];
  keyframes: KeyframesBlock[];
  triggers: TriggerRule[]; // :hover / :focus / :active rules matching the subtree
  digests: StyleDigest[]; // curated computed styles for root + notable nodes
  tokens: ComponentTokens;
  assets: {
    images: AssetEntry[]; // <img>, background/mask url(), <use>/<image> refs
    videos: AssetEntry[];
    svgs: InlineSvg[]; // inline <svg> markup, copyable as-is
  };
}

export interface InlineSvg {
  label: string;
  markup: string; // the (possibly truncated) outerHTML of the <svg>
}

// DeepSeek's grounded explanation of a component (no invented values).
export interface ComponentExplanation {
  summary: string;
  techniques: { title: string; detail: string }[];
  steps: string[];
  gotchas: string[];
}

// ── Live edit overrides ───────────────────────────────────────────────────────
// User edits are stored as CSS overrides keyed by a selector, so they re-apply to
// re-rendered elements for free and export cleanly.

export interface SelectorEdit {
  props: Record<string, string>; // base/desktop structured controls
  states?: Record<string, Record<string, string>>; // pseudo states: { hover: {prop:val} }
  responsive?: Record<string, Record<string, string>>; // breakpoints: { tablet:{}, mobile:{} }
  css?: string; // optional raw declarations for power users
  text?: string; // replacement text content (for text-leaf elements)
  html?: string; // replacement innerHTML (from inline visual-editor edits)
  attrs?: Record<string, string>; // attribute edits (src, href, alt, poster, …)
  label?: string; // human label for the targeted element
}

// Breakpoint max-widths used for responsive overrides.
export const BREAKPOINTS: Record<string, number> = { tablet: 1024, mobile: 640 };

export type StyleOverrides = Record<string, SelectorEdit>; // selector -> edit

// chrome.storage.local["stylelift:overrides"] = { [origin]: StyleOverrides }
export const OVERRIDES_KEY = "stylelift:overrides";

// Structural edits (DOM ops). Order-dependent; replayed on reload (best-effort).
export type StructOpKind =
  | "duplicate"
  | "moveUp"
  | "moveDown"
  | "delete"
  | "insert"
  | "moveBefore";
export interface StructOp {
  selector: string;
  op: StructOpKind;
  label?: string;
  html?: string; // for "insert"
  position?: "before" | "after" | "append"; // for "insert"
  targetSelector?: string; // for "moveBefore" (drag-to-reorder)
}
// chrome.storage.local["stylelift:structops"] = { [origin]: StructOp[] }
export const STRUCT_KEY = "stylelift:structops";

// ── Messaging contract (panel <-> background) ─────────────────────────────────

export interface PolishRequest {
  type: "POLISH";
  tokens: DesignTokens;
}

export interface PolishResponse {
  ok: boolean;
  enrichment?: Enrichment;
  error?: string;
}

export interface ExplainComponentRequest {
  type: "EXPLAIN_COMPONENT";
  blueprint: ComponentBlueprint;
}

export interface ExplainComponentResponse {
  ok: boolean;
  explanation?: ComponentExplanation;
  error?: string;
}

export type RuntimeMessage = PolishRequest | ExplainComponentRequest;

// ── Settings ──────────────────────────────────────────────────────────────────

export interface Settings {
  deepseekApiKey: string;
  deepseekModel: string;
}

export const DEFAULT_MODEL = "deepseek-flash";
/** The models DeepSeek serves today (api-docs.deepseek.com/quick_start/pricing, checked 2026-12-01). */
export const MODELS = ["deepseek-flash", "deepseek-v4-pro"];
/** A saved model that DeepSeek has since retired (deepseek-chat and deepseek-reasoner ended on 2026-07-24) → the default. */
export const currentModel = (saved?: string): string => (saved && MODELS.includes(saved) ? saved : DEFAULT_MODEL);
