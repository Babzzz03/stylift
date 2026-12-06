// Scratch: StyleLift's real exporters run on the captured Lumi page, to see what the website should show.
//   node scripts/.lumi-exports.mjs <captured project dir> <out dir>
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const [src, out] = process.argv.slice(2);
const dom = new JSDOM("<!doctype html>");
for (const k of ["DOMParser", "Node", "Element", "HTMLElement", "NodeFilter", "XMLSerializer"]) globalThis[k] = dom.window[k];
globalThis.document = dom.window.document;
const bundle = mkdtempSync(join(tmpdir(), "sl-lumi-"));
await build({ entryPoints: { rp: "src/panel/react-project.ts", el: "src/panel/elementor.ts" }, outdir: bundle, bundle: true, format: "esm", platform: "neutral", mainFields: ["module", "main"], logLevel: "error" });
const R = await import(pathToFileURL(join(bundle, "rp.js")));
const E = await import(pathToFileURL(join(bundle, "el.js")));

const html = readFileSync(join(src, "index.html"), "utf8");
const local = (u) => join(src, new URL(u).pathname);
const resolvers = {
  fetchText: async (u) => (existsSync(local(u)) ? readFileSync(local(u), "utf8") : null),
  fetchBytes: async (u) => (existsSync(local(u)) ? new Uint8Array(readFileSync(local(u))) : null),
};
const save = (kind, files) => {
  for (const [p, data] of Object.entries(files)) {
    const f = join(out, kind, p);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, data);
  }
  console.log(kind + ":", Object.keys(files).sort().join("  "));
};
save("react", await R.buildReactViteProject(html, "https://lumi.money/", resolvers, "lumi.money"));
save("next", await R.buildNextProject(html, "https://lumi.money/", resolvers, "lumi.money"));
save("elementor", { "lumi.elementor.json": JSON.stringify(E.buildElementorTemplate(html, "Lumi"), null, 2) });
