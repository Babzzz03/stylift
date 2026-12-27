// Brand Kit: colours read and written, families and their shades, readable text, fonts, the logo, and above all what
// must never change (selectors, strings, pictures, scripts, your own edits). Switched off, nothing is different.
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const outdir = mkdtempSync(join(tmpdir(), "sl-brand-"));
await build({ entryPoints: { brand: "src/studio/brand.ts", model: "src/studio/model.ts" }, outdir, bundle: true, format: "esm", platform: "neutral", logLevel: "silent" });
const dom = new JSDOM("<!doctype html>");
globalThis.DOMParser = dom.window.DOMParser;
const B = await import(pathToFileURL(join(outdir, "brand.js")));
const M = await import(pathToFileURL(join(outdir, "model.js")));
const parse = (h) => { const d = new dom.window.DOMParser().parseFromString(h, "text/html"); M.assignIds(d); return d; };

let passed = 0;
const failures = [];
const ok = (c, l) => { if (c) { passed++; console.log(`  ✓ ${l}`); } else { failures.push(l); console.log(`  ✗ ${l}`); } };
const same = (src, want, a = 1) => { const c = B.parseColor(src); return !!c && B.hex(c.rgb) === want && Math.abs(c.a - a) < 0.005; };

// ── reading colours ──
ok(same("#6E8BFF", "#6e8bff") && same("#abc", "#aabbcc") && same("#abcd", "#aabbcc", 0xdd / 255) && same("#11223380", "#112233", 128 / 255), "hex, short hex and hex with alpha");
ok(same("rgb(110, 139, 255)", "#6e8bff") && same("rgb(110 139 255 / 50%)", "#6e8bff", 0.5) && same("rgba(100%, 0%, 0%, .25)", "#ff0000", 0.25), "rgb() old and new, percentages and alpha");
ok(same("hsl(120, 100%, 25%)", "#008000") && same("hsl(.5turn 100% 50%)", "#00ffff") && same("hwb(0 0% 0%)", "#ff0000"), "hsl() and hwb()");
ok(same("oklch(62.8% 0.2577 29.23)", "#ff0000") && same("oklab(1 0 0)", "#ffffff") && same("color(srgb 1 0.5 0)", "#ff8000"), "oklch(), oklab() and color(srgb)");
ok(same("Tomato", "#ff6347") && same("white", "#ffffff"), "named colours");
ok(["var(--x)", "currentColor", "transparent", "rgb(from red r g b)", "#12345", "rgb(var(--a))", "calc(1px)", "inherit"].every((s) => B.parseColor(s) === null), "anything that isn't a plain colour is left to the browser");
let off = 0;
for (let i = 0; i < 4000; i++) { const c = [(i * 37) % 256, (i * 91) % 256, (i * 173) % 256]; const r = B.fromLch(B.toLch(c)); off = Math.max(off, ...r.map((v, k) => Math.abs(v - c[k]))); }
ok(off <= 1, `OKLCH there and back is the same colour (4000 colours, off by at most ${off})`);
const wild = B.fromLch({ l: 0.7, c: 0.4, h: 150 });
ok(wild.every((v) => v >= 0 && v <= 255) && Math.abs(B.toLch(wild).l - 0.7) < 0.02 && Math.abs(B.toLch(wild).h - 150) < 4, "a colour no screen can show keeps its lightness and hue");
ok(Math.abs(B.contrast([0, 0, 0], [255, 255, 255]) - 21) < 0.01 && Math.abs(B.contrast([119, 119, 119], [255, 255, 255]) - 4.48) < 0.02, "contrast matches WCAG");

// ── only values change ──
const swapAll = (from, to) => ({ kit: { id: "k", name: "Acme", primary: to, updatedAt: 0 }, on: true, picks: {}, neutrals: false, fonts: { heading: false, body: false }, logo: false, colors: { [B.keyOf(B.parseColor(from).rgb)]: B.keyOf(B.parseColor(to).rgb) }, greys: {}, families: {}, pages: {} });
const use = swapAll("#ffaacc", "#004433");
const css = (t) => B.applyBrand(`<html><head><style>${t}</style></head><body></body></html>`, use, 0).match(/<style>([\s\S]*?)<\/style>/)[1];
ok(css("#ffaacc{color:#ffaacc}#fac .x:hover{color:#fac}") === "#ffaacc{color:#004433}#fac .x:hover{color:#004433}", "an id that looks like a colour (#ffaacc, #fac) is a selector, not a colour");
ok(css(`.a{content:"#ffaacc";color:#FFAACC}/* #ffaacc ; } */.b{color:rgb(255 170 204/.5)}`) === `.a{content:"#ffaacc";color:#004433}/* #ffaacc ; } */.b{color:rgba(0, 68, 51, 0.5)}`, "strings and comments stay; alpha is kept");
ok(css(`.a{background:url(img#ffaacc.png) #ffaacc;mask:url(#ffaacc)}`) === `.a{background:url(img#ffaacc.png) #004433;mask:url(#ffaacc)}`, "addresses and references stay");
ok(css(`@import url("a.css");@media (min-width:1px){.a{&:hover{border:1px solid #ffaacc}}}@keyframes k{0%{color:#ffaacc}to{color:red}}`) === `@import url("a.css");@media (min-width:1px){.a{&:hover{border:1px solid #004433}}}@keyframes k{0%{color:#004433}to{color:red}}`, "@media, nested rules and keyframes are followed");
ok(css(`.a{background:linear-gradient(90deg,#ffaacc 0%,hsl(336 100% 83.3%) 50%,color-mix(in oklab,#ffaacc,white))}`) === `.a{background:linear-gradient(90deg,#004433 0%,#004433 50%,color-mix(in oklab,#004433,white))}`, "gradients and color-mix(), however the colour is written");
ok(css(`.a{--c:#ffaacc;color:var(--c,#ffaacc);width:calc(100% - 2px)!important;background:url('data:image/svg+xml,%3Csvg fill=%27%23ffaacc%27/%3E')}`) === `.a{--c:#004433;color:var(--c,#004433);width:calc(100% - 2px)!important;background:url('data:image/svg+xml,%3Csvg fill=%27%23004433%27/%3E')}`, "variables, fallbacks and icons drawn in the stylesheet");
const red = swapAll("red", "#004433");
const rcss = (t) => B.applyBrand(`<html><head><style>${t}</style></head></html>`, red, 0).match(/<style>([\s\S]*?)<\/style>/)[1];
ok(rcss(`.red{color:red;animation:red 1s;grid-area:red;font-family:Red,serif;--a:red;--b:red dwarf;border:1px solid RED}.red-500{color:var(--red)}`) === `.red{color:#004433;animation:red 1s;grid-area:red;font-family:Red,serif;--a:#004433;--b:red dwarf;border:1px solid #004433}.red-500{color:var(--red)}`, "a colour's name only counts where a colour goes (not in animations, fonts, areas or classes)");
ok(css(`:root{--p: 336 100% 83.3%;--q: 255, 170, 204;--r:336 100% 83.3%}.a{color:hsl(var(--p));background:rgb(var(--q),.5)}`) === `:root{--p: 165 100% 13.3%;--q: 0, 68, 51;--r:336 100% 83.3%}.a{color:hsl(var(--p));background:rgb(var(--q),.5)}`, "variables that hold only a colour's numbers, where the page reads them as one (shadcn, Tailwind)");
ok(css(`.a{color:#ffaacc`) === `.a{color:#ffaacc` && css(`}} .a{color:#ffaacc}`).endsWith("{color:#004433}"), "a broken stylesheet doesn't break it");

const page = `<!DOCTYPE html><html><head><meta name="theme-color" content="#ffaacc"><script>var c="#ffaacc";</script><!-- #ffaacc --><style data-stylelift="studio-edits">.x{color:#ffaacc}</style></head><body style="font-family: &quot;A;B&quot;, serif; color: #ffaacc; content: &quot;a &amp; b&quot;"><p title="color: #ffaacc" data-x="style=#ffaacc">#ffaacc</p><svg fill="#ffaacc" viewBox="0 0 1 1"><path stroke="#FAC" d="M0 0"></path></svg><a href="#ffaacc">x</a></body></html>`;
const out = B.applyBrand(page, use, 0);
ok(/<meta name="theme-color" content="#004433">/.test(out) && /<svg fill="#004433"/.test(out) && /<path stroke="#004433" d="M0 0">/.test(out), "browser colour and SVG paint change");
ok(out.includes(`<body style="font-family: &quot;A;B&quot;, serif; color: #004433; content: &quot;a &amp; b&quot;">`), "inline styles: quotes, semicolons and & inside them survive");
ok(out.includes(`var c="#ffaacc"`) && out.includes("<!-- #ffaacc -->") && out.includes(`.x{color:#ffaacc}`) && out.includes(`title="color: #ffaacc"`) && out.includes(`>#ffaacc</p>`) && out.includes(`href="#ffaacc"`), "scripts, comments, words, links and your own edits never change");

// ── families ──
const weights = new Map(Object.entries({ "255,255,255": 900, "15,23,42": 500, "59,130,246": 120, "37,99,235": 60, "147,197,253": 30, "239,246,255": 80, "100,116,139": 200, "239,68,68": 6, "34,197,94": 40, "0,0,0": 20 }));
const pal = B.readPalette(weights, "15,23,42", "255,255,255");
const blue = pal.families[0];
ok(blue.name === "Blue" && blue.main === "59,130,246" && ["37,99,235", "147,197,253", "239,246,255"].every((k) => blue.shades.includes(k)), "a blue, its hover, its light step and its pale tint are one family");
ok(pal.greys.includes("15,23,42") && pal.greys.includes("255,255,255") && pal.greys.includes("0,0,0") && pal.families.map((f) => f.name).join() === "Blue,Green,Red", `the page's ink and ground are greys; green and red are their own families (${pal.families.map((f) => f.name + " " + Math.round(f.share * 100) + "%").join(", ")})`);
const kit = { id: "k", name: "Acme", primary: "#ff5a36", second: "#0b7a5e", updatedAt: 0 };
const picks = B.suggestPicks(pal, kit);
ok(picks[blue.id] === "primary" && picks[pal.families[1].id] === "second" && picks[pal.families[2].id] === "keep", "suggested: the main colour, then the second; a rarely used red stays");
const maps = B.brandMaps(pal, kit, picks, false);
ok(maps.colors["59,130,246"] === "255,90,54" && !maps.colors["239,68,68"] && !Object.keys(maps.greys).length, "the family's main colour becomes the brand's exactly; kept families and greys don't move");
const L = (k) => B.toLch(B.rgbOf(k)).l;
const m = (k) => maps.colors[k];
ok(L(m("37,99,235")) < L(m("59,130,246")) && L(m("59,130,246")) < L(m("147,197,253")) && L(m("147,197,253")) < L(m("239,246,255")) && L(m("239,246,255")) > 0.93, "its shades keep their order: darker hover, lighter step, a tint that's still nearly white");
ok(B.toLch(B.rgbOf(m("239,246,255"))).h < 70 || B.toLch(B.rgbOf(m("239,246,255"))).h > 340, "the pale blue tint turns into a pale warm one");
const navy = B.brandMaps(pal, { ...kit, primary: "#111111" }, picks, false);
ok(Object.values(navy.colors).every((k) => B.rgbOf(k).every((v) => v >= 0 && v <= 255)) && navy.colors["59,130,246"] === "17,17,17" && B.toLch(B.rgbOf(navy.colors["147,197,253"])).c < 0.03, "a black brand gives greys, not leftover blue");
const two = B.readPalette(new Map([["10,60,200", 50], ["200,30,30", 40], ["240,120,20", 30], ["255,255,255", 99]]), "0,0,0", "255,255,255");
ok(new Set(two.families.map((f) => f.id)).size === two.families.length, "every family has its own id");

// ── greys follow the brand's text and background ──
const cream = { ...kit, text: "#2b1a10", background: "#fff7e8" };
const g = B.brandMaps(pal, cream, picks, true).greys;
ok(g["15,23,42"] === "43,26,16" && g["255,255,255"] === "255,247,232", "the page's ink and ground become the brand's exactly");
ok(L(g["100,116,139"] || "100,116,139") > L("43,26,16") && L(g["100,116,139"] || "100,116,139") < L("255,247,232"), "a grey in between stays in between");
const dark = B.brandMaps(pal, { ...kit, text: "#f5f5f0", background: "#101418" }, picks, true);
ok(L(dark.greys["255,255,255"]) < 0.25 && L(dark.greys["15,23,42"]) > 0.9, "a light page can become a dark one");
const sh = { ...swapAll("#123456", "#123456"), colors: {}, greys: dark.greys };
ok(/box-shadow:0 1px 2px rgba\(15,23,42,\.3\);color:#f5f5f0/.test(B.applyBrand(`<html><head><style>.a{box-shadow:0 1px 2px rgba(15,23,42,.3);color:#0f172a}</style></head></html>`, sh, 0)), "…and its shadows stay shadows (a light one would glow)");
ok(Object.keys(B.brandMaps(pal, kit, picks, true).greys).length === 0, "without a text and a background colour, greys stay");
ok(B.hex(B.readableOn([[255, 90, 54]], cream, 4.5)) === "#2b1a10" || B.contrast(B.readableOn([[255, 90, 54]], cream, 4.5), [255, 90, 54]) >= 4.5, "readable text uses the brand's own colour when it can");
ok(B.contrast(B.readableOn([[250, 250, 210]], { ...kit }, 4.5), [250, 250, 210]) > 10 && B.contrast(B.readableOn([[20, 20, 60]], { ...kit }, 4.5), [20, 20, 60]) > 10, "…else black or white, whichever reads better");

ok(B.hex(B.readableOn([[30, 40, 220], [120, 130, 255]], { ...kit }, 4.5)) === "#ffffff" && Math.abs(B.worstContrast([255, 255, 255], [[0, 0, 0], [255, 255, 255]]) - 1) < 0.01, "on a gradient, text has to read on its hardest part, not its average");

// ── a tinted page (Lumi): green-black ink, lime and mint, pale green cards ──
const lumi = B.readPalette(new Map(Object.entries({ "246,243,234": 900, "15,46,36": 300, "215,243,107": 90, "159,227,196": 80, "93,112,104": 60, "43,74,63": 20, "13,31,25": 50, "29,74,59": 8, "233,238,219": 70, "224,242,236": 40, "63,143,69": 12 })), "15,46,36", "246,243,234");
ok(["93,112,104", "43,74,63", "13,31,25", "29,74,59"].every((k) => lumi.greys.includes(k)), "greenish small print and near-black frames count as ink, so they follow the text colour");
const lm = B.brandMaps(lumi, { ...kit, primary: "#2b3cff", second: "#ff3d8b" }, B.suggestPicks(lumi, { ...kit, primary: "#2b3cff", second: "#ff3d8b" }), false).colors;
ok(["233,238,219", "224,242,236"].every((k) => L(lm[k] || k) > 0.85), `a nearly white card stays nearly white, even when a lime becomes a deep blue (${["233,238,219", "224,242,236"].map((k) => B.hex(B.rgbOf(lm[k] || k))).join(", ")})`);

const soft = B.nudge([140, 120, 105], [[255, 248, 238]], 4.5);
ok(soft && soft.by < 0.2 && B.contrast(soft.rgb, [255, 248, 238]) >= 4.5 && B.contrast(soft.rgb, [255, 248, 238]) < 5 && B.hex(B.readableOn([[255, 248, 238]], cream, 4.5, [140, 120, 105])) === B.hex(soft.rgb), "text that's nearly readable moves only as far as it needs to, so secondary text stays softer");
ok(B.hex(B.readableOn([[43, 60, 255]], { ...kit }, 4.5, [15, 46, 36])) === "#ffffff", "…and dark text on a button that turned dark still switches to a light colour");
const small = B.readPalette(new Map([["245,246,248", 900], ["11,12,17", 300], ["102,107,122", 400]]), "11,12,17", "245,246,248");
const brown = B.brandMaps(small, { ...kit, text: "#2a1c14", background: "#fff8ee" }, {}, true).greys["102,107,122"];
ok(B.contrast(B.rgbOf(brown), [255, 248, 238]) >= 4.5 && B.contrast(B.rgbOf(brown), [255, 248, 238]) < 8, `grey small print that read well still does, and is still softer than the text (${B.hex(B.rgbOf(brown))})`);
const bareUse = { ...swapAll("#123456", "#123456"), colors: {}, greys: { "255,255,255": "255,247,232", "0,0,0": "43,26,16" } };
ok(B.brandCss({ ...bareUse, pages: { 0: { fixes: {}, big: [], logos: [], plain: { ground: true, ink: true } } } }, 0) === ":where(html) { background-color: #fff7e8; color: #2b1a10; }"
  && !B.brandCss({ ...bareUse, pages: { 0: { fixes: {}, big: [], logos: [], plain: { ground: false, ink: false } } } }, 0), "a page that relies on the browser's white and black gets the brand's, without overruling anything a page sets");

// ── fonts ──
const fonts = { ...swapAll("#123456", "#123456"), colors: {}, kit: { ...kit, heading: { family: "Fraunces", css: '@font-face{font-family:"Fraunces";src:url(f.woff2)}' }, body: { family: "Inter", css: "" } }, fonts: { heading: true, body: true }, families: { geist: "body", "geist mono": "body", inter: "heading" }, pages: { 0: { fixes: { 7: "#ffffff" }, big: ["9"], logos: [] } } };
const f = (t) => B.applyBrand(`<html><head><style>${t}</style></head></html>`, fonts, 0).match(/<style>([\s\S]*?)<\/style>/)[1];
ok(f(`.a{font-family:Geist,"Geist Mono",system-ui,sans-serif!important}`) === `.a{font-family:"Inter","Inter",system-ui,sans-serif!important}`, "a font is swapped by its whole name, quoted or not, and its fallbacks stay");
ok(f(`.a{font:600 16px/1.2 'Geist',serif;--f:"Geist", sans-serif;--g:Geist;--h:Geist is nice}`) === `.a{font:600 16px/1.2 "Inter",serif;--f:"Inter", sans-serif;--g:"Inter";--h:Geist is nice}`, "font shorthand and font variables");
ok(f(`@font-face{font-family:"Geist";src:url(g.woff2)}.a{font-family:Inter}.b{font-family:Geist}`) === `@font-face{font-family:"Geist";src:url(g.woff2)}.a{font-family:"Fraunces"}.b{font-family:"Inter"}`, "two fonts can trade places, and a font's own @font-face keeps its name");
const bc = B.brandCss(fonts, 0);
ok(bc.startsWith("@font-face") && /h1, h2, h3, h4.*\[data-sl-id="9"\] \{ font-family: "Fraunces"/.test(bc) && /\[data-sl-id="7"\] \{ color: #ffffff !important/.test(bc), "its sheet: the font files, headings (and big text) in the heading font, the readability fixes");
ok(B.brandCss(fonts, 1).includes("h1, h2") && !B.brandCss(fonts, 1).includes("data-sl-id"), "another page gets the fonts, not this page's fixes");
ok(B.prettyFamily("__Inter_Fallback_a1b2c3") === "Inter" && B.prettyFamily('"Geist Mono"') === "Geist Mono" && B.firstFamily(`"A, B", serif`) === "A, B", "font names as people know them");
const faces = `/* latin */\n@font-face { font-family: 'X'; src: url(l.woff2); unicode-range: U+0000-00FF, U+20AC; }\n/* greek */\n@font-face { font-family: 'X'; src: url(g.woff2); unicode-range: U+0370-03FF; }`;
ok(/l\.woff2/.test(B.neededFaces(faces, new Set([65]))) && !/g\.woff2/.test(B.neededFaces(faces, new Set([65]))) && /g\.woff2/.test(B.neededFaces(faces, new Set([0x3b1]))), "only the font files the site's own characters need");

// ── the logo ──
const site = parse(`<html><body><header><div class="logo"><i></i>lumi</div><nav><a href="/a">A</a><a href="/b">B</a></nav></header>
  <main><section class="logos"><img alt="Acme logo" src="x.png"><img class="logo" src="y.png"></section><h1>Our logo story</h1><div class="impressive"><img alt="photo" src="p.jpg"></div></main>
  <footer><div class="partners"><img class="logo" src="z.svg"></div><a href="/"><svg viewBox="0 0 1 1"><path d=""></path></svg></a><a href="/x"><svg></svg></a></footer></body></html>`);
const logos = B.findLogos(site);
ok(logos.length === 2 && logos[0].className === "logo" && logos[0].textContent.trim() === "lumi" && logos[1].localName === "svg", `finds the header's (a mark and a name) and the footer's (a picture linking home), never partners' logos (${logos.map((l) => l.localName).join(", ")})`);
const withName = parse(`<header><a class="brand" href="/" aria-label="Acme home"><img src="m.svg"><span>Acme</span></a><ul class="brand-menu"><li>a</li><li>b</li></ul></header>`);
ok(B.findLogos(withName).map((e) => e.localName + "." + e.className).join() === "a.brand", "a link holding the mark and the name is swapped whole");
const bar = parse(`<header><a href="https://acme.com/en"><img class="logo" src="a.svg"></a><a href="/get-started"><svg class="i logo"></svg>Add to Chrome</a><button class="logo-menu"><svg class="logo"></svg></button><a href="https://partner.com/"><img class="logo" src="p.svg"></a></header>`);
ok(B.findLogos(bar, "https://www.acme.com/en/pricing").map((e) => e.getAttribute("src")).join() === "a.svg", "an icon in a button, or a logo linking anywhere but home (a store, a partner), is left alone");
const ids = logos.map((l) => l.getAttribute("data-sl-id"));
const lu = { ...use, logo: true, kit: { ...kit, logo: { src: "data:image/png;base64,AA", w: 200, h: 50 }, logoOnDark: { src: "data:image/png;base64,BB", w: 100, h: 50 } }, pages: { 0: { fixes: {}, big: [], logos: [{ id: ids[0], h: 30, dark: false }, { id: ids[1], h: 24, dark: true }, { id: "9999", h: 10, dark: false }] } } };
const copy = site.cloneNode(true);
const placed = B.placeLogos(copy, lu, 0);
const a1 = copy.querySelector(`[data-sl-id="${ids[0]}"]`), a2 = copy.querySelector(`[data-sl-id="${ids[1]}"]`);
ok(placed === 2 && a1.className === "logo" && a1.children.length === 1 && /height:30px;width:120px/.test(a1.innerHTML) && /AA/.test(a1.innerHTML), "the logo takes the old one's height, in its box");
ok(a2.localName === "img" && a2.getAttribute("src").endsWith("BB") && a2.closest("a").getAttribute("href") === "/" && a2.alt === "Acme", "…and the dark background gets the logo made for it, still linking home");
ok(site.querySelector(".logo").textContent.trim() === "lumi" && B.placeLogos(site.cloneNode(true), { ...lu, logo: false }, 0) === 0 && B.placeLogos(site.cloneNode(true), lu, 3) === 0, "the captured page itself is never touched; off or another page, nothing is placed");

// ── in an export ──
const d = parse(`<html><head><style>.t{color:#ffaacc}</style></head><body><h1>Hi</h1><p class="t">Text</p><p>Other</p></body></html>`);
const [h1, p1, p2] = ["h1", "p.t", "p:last-of-type"].map((q) => d.querySelector(q).getAttribute("data-sl-id"));
const bu = { ...use, pages: { 0: { fixes: { [p1]: "#ffffff" }, big: [], logos: [] } } };
const ex = B.applyBrand(M.buildExportHtml(d, M.setEdit({}, h1, "base", "color", "#ffaacc"), B.brandIds(bu, 0)), bu, 0);
const el = new RegExp(`<p data-sl-id="${p1}"|<p class="t" data-sl-id="${p1}"`);
ok(el.test(ex) && !ex.includes(`data-sl-id="${p2}"`) && /\.t\{color:#004433\}/.test(ex), "an export keeps the ids the brand needs, and no others");
ok(ex.indexOf('data-stylelift="brand"') > 0 && ex.indexOf('data-stylelift="brand"') < ex.indexOf('data-stylelift="studio-edits"') && /#ffaacc !important/.test(ex), "your own edits come last and keep their colours, so they win");
ok(B.brandIds({ ...bu, on: false }, 0).length === 0 && B.brandIds(undefined, 0).length === 0 && M.buildExportHtml(d, {}) === M.buildExportHtml(d, {}, []), "switched off, an export is exactly what it was");
ok(B.pageColors(`<html><head><style>.a{color:#ffaacc;background:rgb(255,170,204)}#fac{top:0}</style></head><body style="color:#010203"></body></html>`).get("255,170,204") === 2, "a page's colours are counted however they're written");

// ── speed ──
let big = "";
for (let i = 0; i < 30000; i++) big += `.c${i}>.d:hover{color:#${((i * 7919) % 16777216).toString(16).padStart(6, "0")};background:linear-gradient(90deg,rgba(255,170,204,.5),#fff) no-repeat;font-family:Geist,sans-serif}\n`;
const bigPage = `<html><head><style>${big}</style></head><body>${`<div class="x" style="color: #ffaacc"><img src="data:image/png;base64,${"A".repeat(4000)}"></div>`.repeat(300)}</body></html>`;
// (against the clock AND against a plain job timed alongside it — a regex pass over the same page: a busy machine — a
// build just before, a screen recording — slows both alike, while a slow brand pass is slow next to it too. Measured
// 15–22× under a load of 170; 40× still catches a pass gone quadratic. The fastest of up to three runs; a first run
// under the time limit ends it.)
let bigOut = "", took = Infinity, ratio = Infinity;
const tries = [];
for (let k = 0; k < 3 && took >= 2500 && ratio >= 40; k++) {
  const r0 = performance.now();
  let hits = 0;
  for (let j = 0; j < 3; j++) hits += (bigPage.match(/#[0-9a-f]{6}\b|rgba?\([^)]*\)/gi) || []).length + bigPage.split("}").length;
  const ref = Math.max(1, performance.now() - r0 + (hits < 0 ? 1 : 0));
  const t0 = performance.now();
  bigOut = B.applyBrand(bigPage, { ...fonts, colors: use.colors }, 0);
  const t = performance.now() - t0;
  tries.push(`${Math.round(t)} ms (${(t / ref).toFixed(1)}× the plain job)`);
  took = Math.min(took, t);
  ratio = Math.min(ratio, t / ref);
}
ok((took < 2500 || ratio < 40) && !bigOut.includes("rgba(255,170,204") && (bigOut.match(/color: #004433/g) || []).length === 300, `a ${(bigPage.length / 1e6).toFixed(1)} MB page with 30,000 rules takes ${tries.join(" / ")}`);

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);
