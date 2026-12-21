// The Links tool's logic (src/shared/links.ts) and what each export does with links: where a link goes (back to the
// original site, a path you set, one of the project's pages, another site, the page itself, nowhere), changing the
// ones that go back to the original site in one go, and every export writing a link set in Studio exactly as it reads
// (React, Next.js, HTML, whole-site HTML and Next.js), with its mark taken off. Links nobody set keep today's behaviour.
//   node scripts/verify-links.mjs
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const outdir = mkdtempSync(join(tmpdir(), "sl-links-"));
await build({
  entryPoints: { links: "src/shared/links.ts", project: "src/panel/project.ts", rp: "src/panel/react-project.ts" },
  outdir,
  bundle: true,
  format: "esm",
  platform: "neutral",
  logLevel: "silent",
});
const dom = new JSDOM("<!doctype html><html><body></body></html>");
globalThis.DOMParser = dom.window.DOMParser;
globalThis.Node = dom.window.Node;
const L = await import(pathToFileURL(join(outdir, "links.js")));
const { buildHtmlProject, buildSiteProject } = await import(pathToFileURL(join(outdir, "project.js")));
const { buildReactViteProject, buildNextProject, buildNextSiteProject } = await import(pathToFileURL(join(outdir, "rp.js")));

let passed = 0;
const failures = [];
const ok = (c, l) => { if (c) { passed++; console.log(`  ✓ ${l}`); } else { failures.push(l); console.log(`  ✗ ${l}`); } };
const parse = (html) => new dom.window.DOMParser().parseFromString(html, "text/html");
const ORIGINAL = "https://catalis.webflow.io/";

console.log("── where each link goes ──");
const page = `<!doctype html><html><head><base href="https://catalis.webflow.io/"></head><body>
  <nav><a data-sl-id="1" href="/about-us">About us</a><a data-sl-id="2" href="https://www.catalis.webflow.io/pricing#plans">Pricing</a>
  <a data-sl-id="3" class="button" href="contact">Get Started</a><a data-sl-id="4" href="/team" data-sl-link>Team</a></nav>
  <a data-sl-id="5" href="https://twitter.com/catalis" aria-label="Twitter"><svg></svg></a><a data-sl-id="6" href="#faq">FAQ</a>
  <a data-sl-id="7" href="mailto:hi@catalis.com">Email</a><a data-sl-id="8" href="#">Soon</a><a data-sl-id="9">No href</a>
  <a data-sl-id="10" href="javascript:void(0)">JS</a><a data-sl-id="11" href="/"><img alt="Catalis logo" src="logo.png"></a></body></html>`;
const links = L.readLinks(parse(page), ORIGINAL, ORIGINAL);
const g = Object.fromEntries(links.map((l) => [l.id, l.group]));
ok(g[1] === "original" && g[2] === "original" && g[3] === "original" && g[11] === "original", "paths, full addresses and www. all count as the original site");
ok(g[4] === "own", "a path set in Studio is a path on your own site");
ok(g[5] === "other" && g[6] === "page" && g[7] === "page", "another site, a #section and an email are told apart");
ok(g[8] === "empty" && g[9] === "empty" && g[10] === "empty", "#, no href and javascript: have no address yet");
ok(links.find((l) => l.id === "3").kind === "button" && links.find((l) => l.id === "11").kind === "image" && links.find((l) => l.id === "11").label === "Catalis logo" && links.find((l) => l.id === "5").label === "Twitter", "labels and kinds: button class, picture links named by their alt or aria-label");
ok(links.find((l) => l.id === "3").abs === "https://catalis.webflow.io/contact", "relative links resolve against the page's <base>");
const sitePages = ["https://catalis.webflow.io/", "https://catalis.webflow.io/about-us"];
const inSite = L.readLinks(parse(page), ORIGINAL, ORIGINAL, sitePages);
ok(inSite.find((l) => l.id === "1").group === "pages" && inSite.find((l) => l.id === "11").group === "pages" && inSite.find((l) => l.id === "3").group === "original", "in a whole-site project, links to its own pages are its pages; the rest still go back");
ok(L.groupOf("/about-us", true, ORIGINAL, ORIGINAL, sitePages) === "pages", "a path you set that is one of the project's pages counts as that page");

console.log("── changing them in one go ──");
const pick = (doc, id) => doc.querySelector(`[data-sl-id="${id}"]`);
let d = parse(page);
let n = L.retargetAll(d, ORIGINAL, ORIGINAL, [], { to: "path" });
ok(n === 4 && pick(d, 1).getAttribute("href") === "/about-us" && pick(d, 2).getAttribute("href") === "/pricing#plans" && pick(d, 3).getAttribute("href") === "/contact" && pick(d, 11).getAttribute("href") === "/", "to paths: the path, query and #part of where each one went");
ok([1, 2, 3, 11].every((i) => pick(d, i).hasAttribute(L.LINK_MARK)) && !pick(d, 5).hasAttribute(L.LINK_MARK), "changed links are marked as set; the others are left alone");
ok(pick(d, 5).getAttribute("href") === "https://twitter.com/catalis" && pick(d, 6).getAttribute("href") === "#faq", "other sites and #sections untouched");
ok(L.retargetAll(d, ORIGINAL, ORIGINAL, [], { to: "path" }) === 0, "a second time there's nothing left to change");
d = parse(page);
L.retargetAll(d, ORIGINAL, ORIGINAL, [], { to: "domain", origin: "https://mysite.com" });
ok(pick(d, 1).getAttribute("href") === "https://mysite.com/about-us" && pick(d, 2).getAttribute("href") === "https://mysite.com/pricing#plans", "to your domain");
d = parse(page);
L.retargetAll(d, ORIGINAL, ORIGINAL, [], { to: "hash" });
ok(pick(d, 1).getAttribute("href") === "#" && pick(d, 3).getAttribute("href") === "#", "to #");
d = parse(page);
n = L.retargetAll(d, ORIGINAL, ORIGINAL, [], { to: "original" });
ok(n === 1 && pick(d, 4).getAttribute("href") === "https://catalis.webflow.io/team", "paths you set can be pointed back at the original site as full addresses");
ok(L.originOf("mysite.com") === "https://mysite.com" && L.originOf("http://a.b.co/x") === "http://a.b.co" && L.originOf("not a domain") === null && L.originOf("localhost") === null, "a typed domain becomes an origin; nonsense is refused");
ok(L.stripLinkMarks('<a href="/a" data-sl-link>a</a><a data-sl-link="" href="/b">b</a>') === '<a href="/a">a</a><a href="/b">b</a>', "marks come off markup");
ok(L.keepSetLink("/about", "https://catalis.webflow.io/about") === "/about" && L.keepSetLink("/about", "/about/") === "/about/" && L.keepSetLink("https://x.io/", "https://x.io/") === "https://x.io/", "a set path stays a path unless the export has the page");

console.log("── what the exports write ──");
const res = { fetchText: async () => null, fetchBytes: async () => new Uint8Array([1]) };
const exp = `<html><head><base href="https://ex.com/"></head><body><header><nav><a href="/pricing">Pricing</a><a href="/about" data-sl-link>About</a><a href="https://ex.com/team" data-sl-link>Team</a><a href="/blog" data-sl-link="">Blog</a></nav></header><main><section><h1>Title</h1><p>Words for a real section, long enough to be one.</p></section></main></body></html>`;
const all = (files) => Object.values(files).filter((v) => typeof v === "string").join("\n");
const rv = all(await buildReactViteProject(exp, "https://ex.com/", res, "ex.com"));
ok(/href="https:\/\/ex\.com\/pricing"/.test(rv) && /href="\/about"/.test(rv) && /href="\/blog"/.test(rv) && /href="https:\/\/ex\.com\/team"/.test(rv), "React: a link nobody set still becomes a full address; set links keep what they say");
ok(!/data-sl-link|dataSlLink/.test(rv), "React: no marks left in the code");
const nx = all(await buildNextProject(exp, "https://ex.com/", res, "ex.com"));
ok(/href="\/about"/.test(nx) && /href="https:\/\/ex\.com\/pricing"/.test(nx) && !/data-sl-link|dataSlLink/.test(nx), "Next.js: the same");
const hp = await buildHtmlProject(exp, "https://ex.com/", res, "ex.com");
ok(/href="\/about"/.test(hp["index.html"]) && /href="\/pricing"/.test(hp["index.html"]) && !/data-sl-link/.test(hp["index.html"]), "HTML: links as written, marks off");
const pages = [
  { url: "https://ex.com/", path: "index.html", title: "Home", html: `<html><head><base href="https://ex.com/"></head><body><a href="/about">About</a><a href="/contact" data-sl-link>Contact</a><a href="/about" data-sl-link>About set</a><a href="/careers">Careers</a></body></html>` },
  { url: "https://ex.com/about", path: "about/index.html", title: "About", html: `<html><body><a href="/" data-sl-link>Home</a></body></html>` },
];
const sp = await buildSiteProject(pages, res, "ex.com");
ok(/<a href="about\/index\.html">About<\/a>/.test(sp["index.html"]) && /<a href="about\/index\.html">About set<\/a>/.test(sp["index.html"]), "site HTML: links to captured pages point at their files, set or not");
ok(/<a href="\/contact">Contact<\/a>/.test(sp["index.html"]) && /<a href="https:\/\/ex\.com\/careers">Careers<\/a>/.test(sp["index.html"]), "site HTML: a set path to a page that isn't captured stays a path; an unset one goes to the original");
ok(/<a href="\.\.\/index\.html">Home<\/a>/.test(sp["about/index.html"]) && !/data-sl-link/.test(sp["index.html"] + sp["about/index.html"]), "site HTML: nested pages link back up, marks off");
const ns = all(await buildNextSiteProject(pages.map(({ url, title, html }) => ({ url, title, html })), res, "ex.com"));
ok(/href="\/contact"/.test(ns) && /href="https:\/\/ex\.com\/careers"/.test(ns) && /href="\/about\/"/.test(ns) && !/data-sl-link|dataSlLink/.test(ns), "Next.js site: set paths kept, captured pages routed, the rest absolute, marks off");

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);
console.log("Links verified ✓");
