// AI edits in Studio (src/studio/ai.ts): what's sent for a part of the page, the price, and above all what's done with
// a reply: only looks and words change, styled words keep their style, and nothing a reply says can add markup.
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const outdir = mkdtempSync(join(tmpdir(), "sl-ai-"));
await build({ entryPoints: { ai: "src/studio/ai.ts", model: "src/studio/model.ts" }, outdir, bundle: true, format: "esm", platform: "neutral", logLevel: "silent" });
const dom = new JSDOM("<!doctype html>");
globalThis.DOMParser = dom.window.DOMParser;
const A = await import(pathToFileURL(join(outdir, "ai.js")));
const M = await import(pathToFileURL(join(outdir, "model.js")));
const parse = (body) => { const d = new dom.window.DOMParser().parseFromString(`<!doctype html><html><body>${body}</body></html>`, "text/html"); M.assignIds(d); return d; };

let passed = 0;
const failures = [];
const ok = (c, l) => { if (c) { passed++; console.log(`  ✓ ${l}`); } else { failures.push(l); console.log(`  ✗ ${l}`); } };
const counter = (from) => () => ++from;

// ── words: styled words are numbered, and keep their style when the words change ──
let d = parse(`<h1>Pay like <em class="g">a local</em>.</h1>`);
let h1 = d.querySelector("h1");
ok(A.markedText(h1) === "Pay like <1>a local</1>." && A.textKind(h1) === "marked", "styled words are numbered in the text that's sent");
const emId = h1.querySelector("em").getAttribute("data-sl-id");
A.setWords(h1, "marked", "Care like <1>a friend</1>, every visit.", counter(100));
ok(h1.innerHTML === `Care like <em class="g" data-sl-id="${emId}">a friend</em>, every visit.`, "new words: the styled part keeps its element, class and layer id");
A.setWords(h1, "marked", "<1>Smile</1> with <1>us</1> <7>today</7>", counter(100));
ok(h1.innerHTML === `<em class="g" data-sl-id="${emId}">Smile</em> with us today`, "a mark used twice, or one it was never given: the words stay, the extra mark doesn't");
A.setWords(h1, "marked", `Hello <img src=x onerror="alert(1)"> &lt;b&gt;`, counter(100));
ok(!h1.querySelector("img") && h1.textContent.includes("<img src=x onerror") && h1.children.length === 0, "markup in a reply is only ever text: it can't add an element");

d = parse(`<a class="btn">Get your card <svg viewBox="0 0 8 8"><path d="M0 0h8"/></svg></a>`);
let a = d.querySelector("a");
ok(A.markedText(a) === "Get your card <1/>", "an icon is a mark of its own");
A.setWords(a, "marked", "Book a visit", counter(100));
ok(a.textContent === "Book a visit " && a.lastElementChild?.localName === "svg", "an icon the reply left out stays where it was");
d = parse(`<p>One<br>Two <b>three</b></p>`);
const p = d.querySelector("p");
ok(A.markedText(p) === "One<1/>Two <2>three</2>", "a line break is a mark too");
A.setWords(p, "marked", "First <2>second</2>", counter(100));
ok(p.innerHTML.startsWith("First <b ") && !p.querySelector("br"), "a line break the reply left out can go");

// split text: one box per word (an animation's), rebuilt with the same kind of box, numbered the same in every copy
const split = `<h2 aria-label="Money that travels"><span class="w" style="display:inline-block">Money</span> <span class="w" style="display:inline-block">that</span> <span class="w" style="display:inline-block">travels</span></h2>`;
const look = () => ({ style: (el) => dom.window.getComputedStyle(el), box: () => ({ width: 100, height: 20 }) });
const d1 = parse(split), d2 = parse(split);
const k1 = A.textKind(d1.querySelector("h2"), look(d1));
ok(k1 === "split", "words set one per box are known as split text");
A.setWords(d1.querySelector("h2"), "split", "Care that comes to you", counter(500));
A.setWords(d2.querySelector("h2"), "split", "Care that comes to you", counter(500));
const boxes = [...d1.querySelectorAll("h2 > span")];
ok(boxes.length === 5 && boxes.every((b) => b.className === "w" && b.style.display === "inline-block") && d1.querySelector("h2").textContent === "Care that comes to you", "new words get the same boxes, one each");
ok(d1.body.innerHTML === d2.body.innerHTML && boxes.map((b) => b.getAttribute("data-sl-id")).join() === "501,502,503,504,505", "the boxes are numbered the same in every copy of the page");
ok(d1.querySelector("h2").getAttribute("aria-label") === "Care that comes to you", "a label that read the old words reads the new ones");
// split text set on two lines (a line break among the boxes, as on Framer headings): still split text, and the break stays
const twoLines = parse(`<h1><span style="display:inline-block">The</span> <span style="display:inline-block">Studio</span> <span style="display:inline-block">For</span><br class="hh-br"> <span style="display:inline-block">Brands</span></h1>`);
const tl = twoLines.querySelector("h1"), brId = tl.querySelector("br").getAttribute("data-sl-id");
ok(A.textKind(tl, look(twoLines)) === "split", "split text with a line break in it is still known as split text (one piece of text, not one per word)");
A.setWords(tl, "split", "Design for people who care", counter(700));
ok(tl.textContent.replace(/\s+/g, " ").trim() === "Design for people who care" && tl.children[3]?.localName === "br" && tl.querySelector("br").getAttribute("data-sl-id") === brId && tl.querySelector("br").className === "hh-br" && tl.querySelectorAll("span").length === 5, "new words keep the line break after the same number of words");

// ── what's sent ──
const page = parse(`<section class="hero" style="background:#ffffff;padding:40px">
  <h1 style="color:#111111;font-size:48px">Pay like <em>a local</em>.</h1>
  <p style="color:#555555">Spend in 150 currencies.</p>
  <div class="row" style="display:flex;gap:12px"><a class="btn" style="background-color:#0f2e24;color:#ffffff">Get your card</a></div>
  <p class="phone-only" style="display:none">Spend in 150 currencies.</p>
  <div class="ticker"><span>Northwind</span><span aria-hidden="true">Northwind</span></div>
  <svg viewBox="0 0 8 8" style="color:#0f2e24"><path style="fill:#0f2e24" d="M0 0h8"/><path style="fill:#0f2e24" d="M0 4h8"/></svg>
</section>`); // (fill as a style: jsdom doesn't read SVG's fill attribute; Chrome does, and the Studio test uses it)
const hero = page.querySelector("section");
const plan = A.describePart(hero, look(page), { colors: ["#0f2e24", "#ffffff"], fonts: ["Geist"] });
const item = (sel) => plan.part.items.find((i) => i.id === page.querySelector(sel).getAttribute("data-sl-id"));
ok(plan && plan.part.items[0].id === hero.getAttribute("data-sl-id") && item("h1").text === "Pay like <1>a local</1>." && item("h1").css.color === "#111111" && item("h1").css["font-size"] === "48px", "the part's items: the section, then each piece of text with its own look");
ok(!plan.part.items.some((i) => i.id === page.querySelector("em").getAttribute("data-sl-id")), "a styled word isn't an item of its own: it's part of its sentence");
ok(item(".btn").css["background-color"] === "#0f2e24" && item(".btn").in === item(".row").id && item(".row").css.display === "flex", "each item says what it sits in; layout boxes come with their layout");
ok(!plan.part.items.some((i) => i.id === page.querySelector(".phone-only").getAttribute("data-sl-id")) && plan.twins.get(item("p").id)?.some((t) => t.id === page.querySelector(".phone-only").getAttribute("data-sl-id") && !t.css), "hidden copies of the same words aren't sent, and change with them");
const tick = page.querySelectorAll(".ticker span");
ok(!plan.part.items.some((i) => i.id === tick[1].getAttribute("data-sl-id")) && plan.twins.get(tick[0].getAttribute("data-sl-id"))?.[0]?.css === true, "a ticker's repeat isn't sent, and follows the first in look and words");
const svgItem = item("svg");
ok(svgItem.css.fill === "#0f2e24" && plan.paints.get(svgItem.id)?.fill.length === 2, "an icon is one item; its shapes' own colour comes along");
ok(plan.part.behind === "#ffffff" && plan.part.colors.length === 2, "what's behind it and the page's colours are sent too");
const btnPage = parse(`<div><a class="go" style="color:#ffffff">Book a visit <svg viewBox="0 0 8 8"><path style="fill:#ffffff" d="M0 0h8"/></svg></a></div>`);
const bp = A.describePart(btnPage.querySelector("div"), look(btnPage), { colors: [], fonts: [] });
const goId = btnPage.querySelector(".go").getAttribute("data-sl-id"), arrow = bp.part.items.find((i) => i.tag === "svg");
ok(bp.part.items.find((i) => i.id === goId)?.text === "Book a visit <1/>" && arrow?.in === goId && arrow.css?.fill === "#ffffff" && bp.paints.get(arrow.id)?.fill.length === 1, "an icon among a button's words is an item too, so it can take a new colour");
const sizes = [{ items: 40, chars: 16000, credits: 1 }, { items: 120, chars: 40000, credits: 2 }, { items: 300, chars: 90000, credits: 4 }];
ok(A.priceOf(plan.part, sizes)?.credits === 1, "a section costs 1 credit");
const many = parse(`<div>${Array.from({ length: 60 }, (_, i) => `<p>Line ${i}</p>`).join("")}</div>`);
ok(A.priceOf(A.describePart(many.querySelector("div"), look(many), { colors: [], fonts: [] }).part, sizes)?.credits === 2, "a bigger part costs more, by the server's price list");
const huge = parse(`<div>${Array.from({ length: 320 }, (_, i) => `<p>Line ${i}</p>`).join("")}</div>`);
ok(A.describePart(huge.querySelector("div"), look(huge), { colors: [], fonts: [] }) === null, "more than one edit can take: it says so instead of sending part of it");

// a box that's only there for its children (display: contents, the root of a Framer page) has no size: its children are read
const boxOf = (d) => ({ style: (el) => dom.window.getComputedStyle(el), box: (el) => (dom.window.getComputedStyle(el).display === "contents" ? { width: 0, height: 0 } : { width: 100, height: 20 }) });
const framer = parse(`<main id="main"><div data-framer-root style="display:contents"><section style="background:#000000"><h1 style="color:#ffffff">Outlay</h1><p>Spend smarter.</p><div style="display:contents"><a style="color:#ffffff">Join</a></div></section></div></main>`);
const fp = A.describePart(framer.querySelector("main"), boxOf(framer), { colors: [], fonts: [] });
const fid = (sel) => framer.querySelector(sel).getAttribute("data-sl-id");
ok(fp && ["h1", "p", "a"].every((t) => fp.part.items.some((i) => i.id === fid(t) && i.text)) && fp.part.items.find((i) => i.id === fid("h1")).in === fid("section"), "a box that only holds its children (display: contents) is looked through: its words are sent");
ok(!fp.part.items.some((i) => i.id === fid("[data-framer-root]")), "and it isn't an item of its own (it has no box to change)");
// a whole page: too much to send whole, so its words alone go (for rewording it all)
const wholePage = parse(`<main>${Array.from({ length: 120 }, (_, i) => `<div style="background:#f${i % 10}f${i % 10}f${i % 10}"><p style="color:#111111">Line ${i}</p><span style="color:#333333;padding:4px">Tag ${i}</span></div>`).join("")}</main>`);
const wm = wholePage.querySelector("main");
ok(A.describePart(wm, look(wholePage), { colors: [], fonts: [] }) === null, "a whole page is more than one edit can take whole");
const wp = A.describePart(wm, look(wholePage), { colors: [], fonts: [] }, true);
ok(wp && wp.part.only === "words" && wp.part.items.length === 240 && wp.part.items.every((i) => i.text && !i.css && !i.in) && wp.texts.size === 240, "its words alone fit: every piece of text, without looks");
ok(A.priceOf(wp.part, sizes)?.credits === 4, "and it's priced by the server's list like any other part");
ok(A.describePart(huge.querySelector("div"), look(huge), { colors: [], fonts: [] }, true) === null, "more words than one edit can take: still too big");

// ── what may be used from a reply ──
const yes = () => true;
const css = A.safeCss({ "background-color": "#0f172a", color: "rgb(248, 250, 252) !important", "font-size": "18px", "background-image": "linear-gradient(90deg, #000 0%, rgba(0,0,0,.5) 100%)", "box-shadow": "0 4px 12px rgba(0,0,0,.2)" }, yes);
ok(css.backgroundColor === "#0f172a" && css.color === "rgb(248, 250, 252)" && css.fontSize === "18px" && css.backgroundImage.startsWith("linear-gradient") && css.boxShadow, "looks are used, in Studio's own names, without !important");
const bad = A.safeCss({
  "background-image": "url(https://evil.example/x.png)", background: "red", position: "fixed", "z-index": "99", content: '"hi"', color: "red; background: url(x)",
  "border-color": "var(--x)", "font-family": "x\\2c y", width: "calc(100% - 1px) } body { display:none", display: "contents", "pointer-events": "none", transition: "all 1s", filter: "url(#f)", "fill": "attr(data-x)", "box-shadow": "/* */ 0 0 red",
}, yes);
ok(Object.keys(bad).length === 0, "never addresses, other properties, variables, escapes or anything that could end the rule");
ok(Object.keys(A.safeCss({ "background-image": "linear-gradient(90deg, red, blue), url(x.png)" }, yes)).length === 0 && A.safeCss({ "background-image": "none" }, yes).backgroundImage === "none", "a background picture can only be a gradient, or none");
ok(Object.keys(A.safeCss({ color: "not-a-colour" }, (k, v) => v !== "not-a-colour")).length === 0, "a value the browser doesn't take is left out");
ok(A.safeWords("Hello <b>there</b> <1>friend</1>") === "Hello there <1>friend</1>" && A.safeWords("<p></p>") === null && A.safeWords(42) === null, "words: only text and the numbered marks");

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);
