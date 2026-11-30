// Try the hosted capture: node web/try-browserless.mjs <url> [--figma] [--out file]
import { writeFileSync } from "node:fs";
import { captureRemote } from "./browserless.mjs";

const args = process.argv.slice(2);
const url = args.find((a) => /^https?:\/\//.test(a));
const outAt = args.indexOf("--out");
const kind = args.includes("--figma") ? "figma" : "html";
if (!url) { console.error("usage: node web/try-browserless.mjs <url> [--figma] [--out file]"); process.exit(2); }
try {
  const r = await captureRemote(url, { kind, say: (t) => console.error("  …", t) });
  if (kind === "figma") {
    const st = r.snapshot.stats;
    console.log(`✓ ${url} measured as Figma layers in ${r.seconds} s: ${st.nodes} layers (${st.texts} texts, ${st.images} pictures, ${st.svgs} vectors, ${st.autoLayout} Auto Layout), ${r.snapshot.width} × ${r.snapshot.height}`);
    if (outAt >= 0) writeFileSync(args[outAt + 1], JSON.stringify(r.snapshot));
  } else {
    console.log(`✓ ${url} captured in ${r.seconds} s: ${(r.html.length / 1024).toFixed(0)} KB · ${r.stats.images} images · ${r.stats.scrollLinked || 0} scroll effects · ${r.stats.scrollReveals || 0} reveals · ${r.stats.gsapMotion || 0} recorded motions · quality ${r.stats.quality ?? "?"}%`);
    for (const w of r.warnings || []) console.log("  ⚠", w);
    if (outAt >= 0) writeFileSync(args[outAt + 1], r.html);
  }
} catch (e) {
  console.error("✗", e instanceof Error ? e.message : e);
  process.exit(1);
}
