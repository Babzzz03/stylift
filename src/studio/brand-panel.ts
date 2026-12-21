// Brand Kit: the Brand tab. Your colours, fonts and logo, what they'll change on this site, and putting them on
// every page. Kits can be kept for other projects (in this browser). See brand.ts for how it's applied.
import { icon } from "../shared/icons";
import { applyBrand, brandMaps, hex, neededFaces, parseColor, prettyFamily, readableOn, readPalette, rgbOf, suggestPicks, type BrandFont, type BrandKit, type BrandSlot, type BrandUse, type Palette } from "./brand";
import { harderToRead, lookAt, type PageLook } from "./brand-measure";

export interface BrandHost {
  el: HTMLElement; // where the tab draws
  /** the Brand tab is the one showing (a slow load must not draw over another tab) */
  active(): boolean;
  project(): string;
  pages(): number;
  /** a page's own address */
  url(i: number): string;
  /** a page as it is now: its HTML, layer ids kept, with your edits' sheet */
  pageHtml(i: number): Promise<string | null>;
  brand(): BrandUse | undefined;
  /** keep the project's brand (or none) and show it everywhere */
  setBrand(use: BrandUse | undefined): Promise<void>;
  toast(msg: string, error?: boolean): void;
  readImage(file: File, done: (src: string, w: number, h: number) => void): void;
}

// ── kits kept for other projects ──────────────────────────────────────────────
const KEY = "brandKits";
export async function savedKits(): Promise<BrandKit[]> {
  try {
    return ((await chrome.storage.local.get(KEY))[KEY] as BrandKit[]) || [];
  } catch {
    return [];
  }
}
const storeKits = (kits: BrandKit[]) => chrome.storage.local.set({ [KEY]: kits });
const newKit = (): BrandKit => ({ id: `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: "", primary: "#4f46e5", updatedAt: Date.now() });

// ── fonts ─────────────────────────────────────────────────────────────────────
const POPULAR = "Inter,Geist,Manrope,DM Sans,Plus Jakarta Sans,Poppins,Outfit,Space Grotesk,Sora,Work Sans,Figtree,Onest,Instrument Sans,Bricolage Grotesque,Archivo,Montserrat,Nunito,Open Sans,Roboto,Lato,Instrument Serif,Fraunces,Playfair Display,Lora,Newsreader,EB Garamond,DM Serif Display,Source Serif 4,Merriweather,Libre Baskerville,Cormorant Garamond,JetBrains Mono,IBM Plex Mono,Space Mono".split(",");
const STYLES = [":ital,wght@0,100..900;1,100..900", ":wght@100..900", ":ital,wght@0,400;0,500;0,600;0,700;1,400", ":wght@400;500;600;700", ":ital,wght@0,400;0,700;1,400", ":wght@400;700", ":ital@0;1", ""];
/** A font by name from Google Fonts (open licences): its @font-face rules, with as many weights as it has. */
export async function googleFont(name: string): Promise<BrandFont | null> {
  for (const style of STYLES) {
    const r = await fetch(`https://fonts.googleapis.com/css2?family=${encodeURIComponent(name.trim()).replace(/%20/g, "+")}${style}&display=swap`, { credentials: "omit", referrerPolicy: "no-referrer" });
    if (!r.ok) continue;
    const css = await r.text();
    const family = /font-family:\s*['"]([^'"]+)['"]/.exec(css)?.[1];
    if (family) return { family, css };
  }
  return null;
}
const FORMATS: Record<string, string> = { woff2: "woff2", woff: "woff", ttf: "truetype", otf: "opentype" };
function fileFont(file: File): Promise<BrandFont> {
  return new Promise((done, fail) => {
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    if (!FORMATS[ext]) return fail(new Error("Use a .woff2, .woff, .ttf or .otf file."));
    if (file.size > 1_500_000) return fail(new Error("That font is over 1.5 MB. A .woff2 version is much smaller."));
    const family = file.name.replace(/\.[^.]+$/, "").replace(/[-_ ]?(variable.*|\[.*|vf|regular|bold|medium|semibold|light|italic)$/i, "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[-_]+/g, " ").replace(/["\;{}<>]/g, "").trim() || "Brand font";
    const fr = new FileReader();
    fr.onload = () => done({ family, css: `@font-face { font-family: "${family}"; src: url("${String(fr.result)}") format("${FORMATS[ext]}"); font-weight: 100 900; font-display: swap; }` });
    fr.onerror = () => fail(new Error("That file couldn't be read."));
    fr.readAsDataURL(file);
  });
}
/** Fonts a brand never replaces: code and icons. */
const SPECIAL = /mono|code|courier|consolas|menlo|icon|awesome|material|symbol|emoji/i;

// ── the tab ───────────────────────────────────────────────────────────────────
type ColorKey = "primary" | "second" | "accent" | "text" | "background";
const COLORS: { key: ColorKey; label: string; hint: string }[] = [
  { key: "primary", label: "Main", hint: "Your main brand colour" },
  { key: "second", label: "Second", hint: "Optional" },
  { key: "accent", label: "Accent", hint: "Optional" },
  { key: "text", label: "Text", hint: "Optional, with Background" },
  { key: "background", label: "Background", hint: "Optional, with Text" },
];
const SLOT: Record<BrandSlot, string> = { primary: "Main", second: "Second", accent: "Accent", keep: "Keep" };
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function createBrandPanel(host: BrandHost) {
  let project = "";
  let kit = newKit();
  let kits: BrandKit[] = [];
  let looks = new Map<number, { stamp: string; look: PageLook }>();
  let palette: Palette | null = null;
  let picks: Record<string, BrandSlot> = {};
  let picked = false; // the choices are the user's (or the project's) own, not suggestions
  let want = { neutrals: true, heading: true, body: true, logo: true };
  let busy = "";
  let problem = "";
  let changed = false; // since it was last applied
  let fontNote: Partial<Record<"heading" | "body", string>> = {};
  let run = 0; // a newer read or apply replaces an older one

  const h = (tag: string, cls = "", text = "") => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  };
  const visible = () => host.el.querySelector(".bk") !== null;
  const draw = () => visible() && render();
  const touch = () => {
    changed = true;
    draw();
  };

  /** Start over for another project: its own brand, or a new kit. */
  async function load(): Promise<void> {
    project = host.project();
    looks = new Map();
    palette = null;
    problem = "";
    changed = false;
    fontNote = {};
    const use = host.brand();
    kit = use ? structuredClone(use.kit) : newKit();
    picks = use ? { ...use.picks } : {};
    picked = !!use;
    want = use ? { neutrals: use.neutrals, heading: use.fonts.heading, body: use.fonts.body, logo: use.logo } : { neutrals: true, heading: true, body: true, logo: true };
    kits = await savedKits();
  }

  /** Look at every page (only those that changed since last time). */
  async function read(me: number): Promise<boolean> {
    const n = host.pages();
    for (let i = 0; i < n; i++) {
      const html = await host.pageHtml(i);
      if (me !== run) return false;
      if (!html) continue;
      const stamp = `${html.length}:${html.slice(-4000)}`;
      if (looks.get(i)?.stamp === stamp) continue;
      busy = n > 1 ? `Reading page ${i + 1} of ${n}…` : "Reading the page's colours and fonts…";
      draw();
      const look = await lookAt(html, host.url(i));
      if (me !== run) return false;
      looks.set(i, { stamp, look });
    }
    const all = [...looks.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v.look);
    if (!all.length) return false;
    const weights = new Map<string, number>();
    for (const l of all) for (const [k, w] of l.weights) weights.set(k, (weights.get(k) || 0) + w);
    palette = readPalette(weights, all[0].text, all[0].background);
    const suggested = suggestPicks(palette, kit);
    picks = picked ? { ...suggested, ...picks } : suggested;
    return true;
  }
  async function refresh(): Promise<void> {
    const me = ++run;
    problem = "";
    try {
      await read(me);
    } catch (e) {
      problem = e instanceof Error ? e.message : String(e);
    }
    if (me !== run) return;
    busy = "";
    draw();
  }

  /** Which of the page's fonts give way to the brand's heading font, and which to its text font. */
  function fontRoles(): { families: BrandUse["families"]; head: string[]; body: string[] } {
    const sum = new Map<string, { name: string; head: number; body: number }>();
    for (const { look } of looks.values())
      for (const [k, f] of look.fonts) {
        const s = sum.get(k) || { name: f.name, head: 0, body: 0 };
        sum.set(k, { name: f.name, head: s.head + f.head, body: s.body + f.body });
      }
    const families: BrandUse["families"] = {};
    const head: string[] = [];
    const body: string[] = [];
    for (const [k, f] of [...sum].sort((a, b) => b[1].head + b[1].body - a[1].head - a[1].body)) {
      if (SPECIAL.test(k) || !k) continue;
      const role = f.head > f.body ? "heading" : "body";
      families[k] = role;
      const name = prettyFamily(f.name);
      if (f.head > 0 && !head.includes(name) && (role === "heading" || !head.length)) head.push(name);
      if (role === "body" && !body.includes(name)) body.push(name);
    }
    return { families, head, body };
  }

  async function apply(): Promise<void> {
    if (!parseColor(kit.primary)) return host.toast("Add your main colour first.", true);
    const me = ++run;
    const n = host.pages();
    try {
      busy = "Getting ready…";
      problem = "";
      draw();
      if (!(await read(me)) || !palette) throw new Error("The page couldn't be read.");
      const chars = new Set<number>();
      for (const { look } of looks.values()) look.chars.forEach((c) => chars.add(c));
      const slim = (f?: BrandFont) => f && { family: f.family, css: neededFaces(f.css, chars) };
      const use: BrandUse = {
        kit: { ...structuredClone(kit), heading: slim(kit.heading), body: slim(kit.body) },
        on: true,
        picks: { ...picks },
        neutrals: want.neutrals,
        fonts: { heading: want.heading, body: want.body },
        logo: want.logo,
        ...brandMaps(palette, kit, picks, want.neutrals),
        families: fontRoles().families,
        pages: {},
      };
      let kept = 0;
      for (const [i, { look }] of looks) {
        busy = n > 1 ? `Checking page ${i + 1} of ${n} is easy to read…` : "Checking it's all easy to read…";
        draw();
        use.pages[i] = { fixes: {}, big: use.kit.heading && want.heading ? look.texts.filter((t) => t.size >= 30 && !t.heading).map((t) => t.id) : [], logos: look.logos, plain: look.plain };
        const html = await host.pageHtml(i);
        if (me !== run) return;
        if (!html) continue;
        const after = await lookAt(applyBrand(html, use, i));
        if (me !== run) return;
        for (const t of harderToRead(look, after)) {
          use.pages[i].fixes[t.id] = hex(readableOn(t.grounds, kit, t.need, t.ink));
          kept++;
        }
      }
      await host.setBrand(use);
      changed = false;
      picked = true;
      const colors = Object.keys(use.colors).length + Object.keys(use.greys).length;
      host.toast(`Your brand is on ${n > 1 ? `all ${n} pages` : "the page"}: ${plural(colors, "colour")} changed${kept ? `, ${plural(kept, "text")} kept easy to read` : ""}.`);
    } catch (e) {
      problem = e instanceof Error ? e.message : String(e);
      host.toast("The brand couldn't be applied: " + problem, true);
    }
    if (me !== run) return;
    busy = "";
    draw();
  }

  // ── drawing ──
  function section(title: string, ic: Parameters<typeof icon>[0]): HTMLElement {
    const s = h("div", "sec");
    const t = h("h4");
    t.innerHTML = icon(ic, 14);
    t.append(h("span", "", title));
    s.append(t);
    return s;
  }
  function button(label: string, fn: () => void, ic?: Parameters<typeof icon>[0], cls = "mini"): HTMLButtonElement {
    const b = h("button", cls) as HTMLButtonElement;
    b.type = "button";
    if (ic) b.innerHTML = icon(ic, 14);
    b.append(label);
    b.addEventListener("click", fn);
    return b;
  }
  function pickFile(accept: string, done: (f: File) => void): void {
    const i = document.createElement("input");
    i.type = "file";
    i.accept = accept;
    i.addEventListener("change", () => i.files?.[0] && done(i.files[0]));
    i.click();
  }
  function toggle(label: string, small: string, on: boolean, set: (v: boolean) => void, off = false): HTMLElement {
    const l = h("label", "bk-toggle toggle" + (off ? " off" : ""));
    const i = h("input") as HTMLInputElement;
    i.type = "checkbox";
    i.setAttribute("role", "switch");
    i.checked = on && !off;
    i.disabled = off;
    i.addEventListener("change", () => {
      set(i.checked);
      touch();
    });
    const words = h("span", "bk-words");
    words.append(h("b", "", label), h("small", "", small));
    l.append(words, i, h("span", "switch"));
    return l;
  }

  function colorRow(c: (typeof COLORS)[number]): HTMLElement {
    const row = h("div", "field");
    const id = `bk-${c.key}`;
    const label = h("label", "", c.label) as HTMLLabelElement;
    label.htmlFor = id;
    const wrap = h("div", "color-row");
    const pick = h("input") as HTMLInputElement;
    pick.type = "color";
    pick.setAttribute("aria-label", `${c.label} colour`);
    const value = kit[c.key];
    const parsed = value ? parseColor(value) : null;
    pick.value = parsed ? hex(parsed.rgb) : "#888888";
    if (!value) pick.classList.add("none");
    const text = h("input") as HTMLInputElement;
    text.id = id;
    text.value = value || "";
    text.placeholder = c.hint;
    text.spellcheck = false;
    const set = (v: string) => {
      if (!v && c.key !== "primary") delete kit[c.key];
      else kit[c.key] = v;
      if (palette && !picked) picks = suggestPicks(palette, kit);
      for (const [f, slot] of Object.entries(picks)) if (slot !== "keep" && slot !== "primary" && !kit[slot]) picks[f] = "keep";
      touch();
    };
    pick.addEventListener("input", () => (text.value = pick.value)); // the picker stays open while you look
    pick.addEventListener("change", () => set(pick.value));
    text.addEventListener("change", () => {
      const v = text.value.trim();
      const p = parseColor(v) || parseColor("#" + v);
      if (v && !p) {
        host.toast(`“${v}” isn't a colour. Try a hex code like #4f46e5.`, true);
        text.value = kit[c.key] || "";
      } else if (!v && c.key === "primary") text.value = kit.primary;
      else set(p ? hex(p.rgb) : "");
    });
    wrap.append(pick, text);
    if (value && c.key !== "primary") {
      const x = button("", () => set(""), "close", "bk-x");
      x.setAttribute("aria-label", `Remove the ${c.label.toLowerCase()} colour`);
      wrap.append(x);
    }
    row.append(label, wrap);
    return row;
  }

  function fontRow(role: "heading" | "body"): HTMLElement {
    const box = h("div", "bk-font");
    const row = h("div", "field");
    const label = h("label", "", role === "heading" ? "Headings" : "Text") as HTMLLabelElement;
    label.htmlFor = `bk-font-${role}`;
    const wrap = h("div", "color-row");
    const i = h("input") as HTMLInputElement;
    i.id = `bk-font-${role}`;
    i.value = kit[role]?.family || "";
    i.placeholder = "Google font name";
    i.spellcheck = false;
    i.setAttribute("list", "bk-fonts");
    i.addEventListener("change", async () => {
      const name = i.value.trim();
      if (!name) {
        delete kit[role];
        delete fontNote[role];
        return touch();
      }
      if (name.toLowerCase() === kit[role]?.family.toLowerCase()) return;
      fontNote[role] = `Finding ${name}…`;
      draw();
      try {
        const f = await googleFont(name);
        if (f) {
          kit[role] = f;
          delete fontNote[role];
          return touch();
        }
        fontNote[role] = `“${name}” isn't on Google Fonts. Check the spelling, or upload the font file.`;
      } catch {
        fontNote[role] = "Google Fonts couldn't be reached. Check your connection, or upload the font file.";
      }
      draw();
    });
    const up = button("", () => pickFile(".woff2,.woff,.ttf,.otf", (f) =>
      fileFont(f).then(
        (font) => {
          kit[role] = font;
          delete fontNote[role];
          touch();
        },
        (e: Error) => host.toast(e.message, true),
      )), "upload", "bk-x");
    up.dataset.tip = "Upload a font file you have a licence for";
    up.setAttribute("aria-label", `Upload the ${role === "heading" ? "headings" : "text"} font`);
    wrap.append(i, up);
    row.append(label, wrap);
    box.append(row);
    if (fontNote[role]) box.append(h("div", "hint bk-note", fontNote[role]));
    return box;
  }

  function logoRow(key: "logo" | "logoOnDark", label: string): HTMLElement {
    const row = h("div", "bk-logo" + (key === "logoOnDark" ? " dark" : ""));
    const cur = kit[key];
    const choose = () =>
      pickFile("image/svg+xml,image/png,image/webp,image/jpeg", (f) => {
        if (f.size > 500_000) return host.toast("That logo is over 500 KB. Export it as an SVG or a smaller PNG.", true);
        host.readImage(f, (src, w, hh) => {
          kit[key] = { src, w, h: hh };
          touch();
        });
      });
    const b = button(cur ? "" : label, choose, cur ? undefined : "upload", "bk-drop");
    if (cur) {
      const img = h("img") as HTMLImageElement;
      img.src = cur.src;
      img.alt = label;
      b.append(img);
      b.setAttribute("aria-label", `Change: ${label}`);
    }
    row.append(b);
    if (cur) {
      const x = button("", () => {
        delete kit[key];
        touch();
      }, "trash", "bk-x");
      x.setAttribute("aria-label", `Remove: ${label}`);
      row.append(x);
    }
    return row;
  }

  function siteSection(): HTMLElement {
    const s = section("What changes", "brush");
    if (busy || !palette) {
      const w = h("div", "bk-busy", busy || problem || "Reading the page…");
      w.setAttribute("role", "status");
      s.append(w);
      if (problem && !busy) s.append(button("Try again", () => void refresh(), "redo"));
      return s;
    }
    const shown = palette.families.filter((f, i) => i < 6 && (f.share >= 0.01 || (picks[f.id] || "keep") !== "keep"));
    for (const f of shown) {
      const row = h("div", "bk-fam");
      const slot = picks[f.id] || "keep";
      const sw = h("div", "bk-sw");
      for (const c of f.shades.slice(0, 3)) {
        const i = h("i");
        i.style.background = hex(rgbOf(c));
        sw.append(i);
      }
      const to = h("i", "bk-to");
      const target = slot !== "keep" && parseColor(kit[slot] || kit.primary);
      to.style.background = target ? hex(target.rgb) : hex(rgbOf(f.main));
      const words = h("span", "bk-words");
      const pct = Math.round(f.share * 100);
      words.append(h("b", "", f.name), h("small", "", plural(f.shades.length, "shade")));
      row.dataset.tip = `${pct < 1 ? "Under 1" : pct}% of the colour you see`;
      const sel = h("select") as HTMLSelectElement;
      sel.setAttribute("aria-label", `${f.name} becomes`);
      for (const k of ["primary", "second", "accent", "keep"] as BrandSlot[]) {
        if (k !== "keep" && !kit[k]) continue;
        const o = h("option", "", SLOT[k]) as HTMLOptionElement;
        o.value = k;
        o.selected = k === slot;
        sel.append(o);
      }
      sel.addEventListener("change", () => {
        picks[f.id] = sel.value as BrandSlot;
        picked = true;
        touch();
      });
      row.append(sw, words, to, sel);
      s.append(row);
    }
    if (!shown.length) s.append(h("div", "hint", "This page is black, white and grey. Add a Text and a Background colour to change it."));
    const rest = palette.families.length - shown.length;
    if (rest > 0) s.append(h("div", "hint", `${plural(rest, "rarely used colour")} stay${rest === 1 ? "s" : ""} as ${rest === 1 ? "it is" : "they are"}.`));

    const both = !!(kit.text && kit.background);
    s.append(toggle("Backgrounds and text", both ? "Greys follow your Text and Background colours" : "Add both colours above to use this", want.neutrals, (v) => (want.neutrals = v), !both));
    const roles = fontRoles();
    if (kit.heading) s.append(toggle("Headings", `${roles.head[0] || "Heading fonts"} → ${kit.heading.family}`, want.heading, (v) => (want.heading = v)));
    if (kit.body) s.append(toggle("Text", `${roles.body.slice(0, 2).join(", ") || "Text fonts"} → ${kit.body.family}`, want.body, (v) => (want.body = v)));
    const spots = [...looks.values()].reduce((n, l) => n + l.look.logos.length, 0);
    if (kit.logo) s.append(toggle("Logo", spots ? `${plural(spots, "logo")} found on ${host.pages() > 1 ? "the site" : "the page"}` : "No logo found in a header or footer", want.logo, (v) => (want.logo = v), !spots));
    s.append(h("div", "hint", "Text that would get hard to read is fixed for you. Photos, videos and your own edits stay as they are."));
    return s;
  }

  function render(): void {
    const use = host.brand();
    const n = host.pages();
    const top = host.el.scrollTop;
    const wrap = h("div", "bk");

    const s1 = section("Brand Kit", "brush");
    if (!use) s1.append(h("div", "hint", `Put ${n > 1 ? `all ${n} pages` : "this page"} in your own colours, fonts and logo. What you captured is kept, so you can switch back any time.`));
    if (kits.length) {
      const row = h("div", "field");
      const label = h("label", "", "Kit") as HTMLLabelElement;
      label.htmlFor = "bk-kit";
      const sel = h("select") as HTMLSelectElement;
      sel.id = "bk-kit";
      const known = kits.some((k) => k.id === kit.id);
      for (const k of [...(known ? [] : [{ id: "", name: kit.name || "This project's" }]), ...kits, { id: "new", name: "New kit…" }]) {
        const o = h("option", "", k.name || "Untitled") as HTMLOptionElement;
        o.value = k.id;
        o.selected = k.id === kit.id || (!known && !k.id);
        sel.append(o);
      }
      sel.addEventListener("change", () => {
        const found = kits.find((k) => k.id === sel.value);
        if (!found && sel.value !== "new") return;
        kit = found ? structuredClone(found) : newKit();
        picked = false;
        fontNote = {};
        if (palette) picks = suggestPicks(palette, kit);
        touch();
      });
      row.append(label, sel);
      s1.append(row);
    }
    const nameRow = h("div", "field");
    const nameLabel = h("label", "", "Name") as HTMLLabelElement;
    nameLabel.htmlFor = "bk-name";
    const name = h("input") as HTMLInputElement;
    name.id = "bk-name";
    name.value = kit.name;
    name.placeholder = "Your brand";
    name.addEventListener("change", () => {
      kit.name = name.value.trim();
      changed = true;
    });
    nameRow.append(nameLabel, name);
    s1.append(nameRow);
    wrap.append(s1);

    const s2 = section("Colours", "palette");
    for (const c of COLORS) s2.append(colorRow(c));
    wrap.append(s2);

    const s3 = section("Fonts", "type");
    const list = h("datalist") as HTMLDataListElement;
    list.id = "bk-fonts";
    for (const f of POPULAR) {
      const o = h("option") as HTMLOptionElement;
      o.value = f;
      list.append(o);
    }
    s3.append(fontRow("heading"), fontRow("body"), list);
    wrap.append(s3);

    const s4 = section("Logo", "image");
    s4.append(logoRow("logo", "Upload your logo"));
    if (kit.logo) s4.append(logoRow("logoOnDark", "For dark backgrounds"));
    wrap.append(s4);

    const keep = h("div", "sec");
    const isSaved = kits.some((k) => k.id === kit.id);
    const row = h("div", "btn-row");
    row.append(
      button(isSaved ? "Update saved kit" : "Save for other projects", async () => {
        kit.name ||= "My brand";
        const next = { ...structuredClone(kit), updatedAt: Date.now() };
        const list2 = [next, ...kits.filter((k) => k.id !== kit.id)];
        try {
          await storeKits(list2);
          kits = list2;
          host.toast(`Saved “${kit.name}”. Pick it under Kit in any project.`);
        } catch {
          host.toast("That kit is too big to save. Use smaller font or logo files.", true);
        }
        draw();
      }, "check"),
    );
    if (isSaved)
      row.append(
        button("Delete", async () => {
          kits = kits.filter((k) => k.id !== kit.id);
          await storeKits(kits);
          host.toast("Kit deleted. Projects using it keep their copy.");
          draw();
        }, "trash", "mini danger"),
      );
    keep.append(row);
    wrap.append(keep, siteSection());

    const foot = h("div", "bk-foot");
    const go = button(use ? (changed ? `Update ${n > 1 ? `all ${n} pages` : "the page"}` : "Brand applied") : `Use on ${n > 1 ? `all ${n} pages` : "this page"}`, () => void apply(), use && !changed ? "check" : "brush", "tb-primary bk-go");
    go.disabled = !!busy || (!!use && !changed);
    foot.append(go);
    if (use) {
      const r = h("div", "btn-row");
      r.append(
        button(use.on ? "Show original" : "Show brand", async () => {
          await host.setBrand({ ...use, on: !use.on });
          draw();
        }, use.on ? "eyeOff" : "eye"),
        button("Remove", async () => {
          await host.setBrand(undefined);
          changed = false;
          host.toast("Brand removed. The site is as you captured it, with your edits.");
          draw();
        }, "trash", "mini danger"),
      );
      for (const b of Array.from(r.children) as HTMLButtonElement[]) b.disabled = !!busy;
      foot.append(r);
      if (!use.on) foot.append(h("div", "hint", "You're looking at the original. Exports leave the brand out too until you show it again."));
    }
    wrap.append(foot);
    host.el.replaceChildren(wrap);
    host.el.scrollTop = top;
  }

  return {
    /** Show the tab. */
    async show(): Promise<void> {
      if (project !== host.project()) await load();
      if (!host.active()) return;
      render();
      void refresh();
    },
    // for tests
    state: () => ({ kit, picks, palette, want, busy, problem, changed, kits }),
    set(k: Partial<BrandKit>): void {
      Object.assign(kit, k);
      if (palette && !picked) picks = suggestPicks(palette, kit);
      touch();
    },
    apply,
  };
}
