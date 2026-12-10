// Copy to Figma: the in-page converter (src/figma-paste/entry.ts, with @figit/dom-to-figma, MIT) bundled into one
// file the extension runs in a copy's preview tab → public/figma-paste.js (copied into dist/ by the build).
// Its licence notices go beside it in public/THIRD-PARTY-NOTICES.txt.
import { build } from "esbuild";
import { readFileSync, writeFileSync } from "node:fs";

const r = await build({
  entryPoints: ["src/figma-paste/entry.ts"],
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "es2021",
  minify: true,
  legalComments: "none",
  write: false,
  metafile: true,
  define: { "process.env.NODE_ENV": '"production"', global: "globalThis" },
});
const banner = "/* StyleLift Copy to Figma. Includes open-source packages (@figit/dom-to-figma and others): see THIRD-PARTY-NOTICES.txt */\n";
writeFileSync("public/figma-paste.js", banner + r.outputFiles[0].text);

// the notices: each bundled package's own licence text
// (the packages really in the bundle, read from esbuild's list of inputs)
const pkgs = [...new Set(Object.keys(r.metafile.inputs).map((f) => f.match(/node_modules\/((?:@[^/]+\/)?[^/]+)/)?.[1]).filter(Boolean))].sort();
const parts = ["StyleLift's Copy to Figma includes these open-source packages. Their licences follow.\n"];
for (const p of pkgs) {
  let meta, text = "";
  try {
    meta = JSON.parse(readFileSync(`node_modules/${p}/package.json`, "utf8"));
  } catch {
    continue;
  }
  for (const f of ["LICENSE", "LICENSE.md", "LICENSE.txt", "license", "LICENCE"]) {
    try {
      text = readFileSync(`node_modules/${p}/${f}`, "utf8");
      break;
    } catch {
      /* next name */
    }
  }
  parts.push(`\n==== ${p} ${meta.version} (${meta.license || "see below"}) ====\n${text.trim() || `License: ${meta.license}`}\n`);
}
writeFileSync("public/THIRD-PARTY-NOTICES.txt", parts.join(""));
console.log(`Copy to Figma → public/figma-paste.js (${Math.round(r.outputFiles[0].text.length / 1024)} KB), THIRD-PARTY-NOTICES.txt (${parts.length - 1} packages)`);
