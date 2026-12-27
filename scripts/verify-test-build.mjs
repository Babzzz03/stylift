// The build browser tests load (scripts/test-build.mjs): a build that would reach the live site or send analytics is
// spotted, and so is one older than the code. Fixture folders only; nothing is built.
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { liveSettings, newerSource } from "./test-build.mjs";

let passed = 0, failed = 0;
const ok = (c, m) => { if (c) passed++; else failed++; console.log(`  ${c ? "✓" : "✗"} ${m}`); };
const build = (js) => {
  const dir = mkdtempSync(join(tmpdir(), "sl-tb-"));
  mkdirSync(join(dir, "assets"));
  writeFileSync(join(dir, "manifest.json"), "{}");
  writeFileSync(join(dir, "assets", "studio-x1.js"), js);
  return dir;
};

const release = build(`const Ue="https://stylelift.org".trim().replace(/\\/+$/,"");x.init("phc_${"a".repeat(43)}",{api_host:h})`);
const r = liveSettings(release);
ok(r.server === "https://stylelift.org" && r.analytics, "a release build: its live server and its analytics key are found");
const test = build(`const Ue="".trim().replace(/\\/+$/,"");const t=void 0;fetch("https://stylelift.org/pricing")`);
const t = liveSettings(test);
ok(t.server === "" && !t.analytics, "a test build: no server, no key (a link to the site's pages isn't a server)");

// older than the code: a source file changed after the build's stamp; generated files don't count
const root = mkdtempSync(join(tmpdir(), "sl-tb-root-"));
mkdirSync(join(root, "src", "studio"), { recursive: true });
const dist = join(root, "dist-test");
mkdirSync(dist);
writeFileSync(join(dist, ".metadata_never_index"), "");
writeFileSync(join(root, "src", "studio", "ai.ts"), "");
writeFileSync(join(root, "src", "studio", "motion-runtime.generated.ts"), "");
const at = (f, s) => utimesSync(f, s, s);
const now = Date.now() / 1000;
at(join(dist, ".metadata_never_index"), now - 60);
at(join(root, "src", "studio", "ai.ts"), now - 120);
at(join(root, "src", "studio", "motion-runtime.generated.ts"), now);
ok(newerSource(dist, root) === "", "a build newer than the code is up to date (a file every build writes again doesn't count)");
at(join(root, "src", "studio", "ai.ts"), now);
ok(newerSource(dist, root) === join("src", "studio", "ai.ts"), "a source changed after the build: it says which");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
