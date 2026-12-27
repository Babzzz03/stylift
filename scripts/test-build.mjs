// The extension build that browser tests and tools load: dist-test/ (npm run build:test), not dist/.
// npm run build takes the live server address (VITE_STYLELIFT_API) and the PostHog key from .env.local, so a test on
// dist/ would make accounts and AI edits on stylelift.org and send its clicks to the analytics project.
//   import { testBuild } from "./test-build.mjs";
//   const DIST = testBuild();                 // dist-test/, or SL_DIST; stops with a clear message when it won't do
//   const DIST = testBuild({ local: true });  // a test with its own server: a build naming a real one is never used
// SL_LIVE_BUILD=1 (with SL_DIST=dist) is for when you mean to load the release build, analytics and all.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/** What in a build would reach the outside: the server it sends AI and review requests to, an analytics key. */
export function liveSettings(dir) {
  const found = { server: "", analytics: false };
  const assets = join(dir, "assets");
  for (const f of existsSync(assets) ? readdirSync(assets).filter((n) => n.endsWith(".js")) : []) {
    const js = readFileSync(join(assets, f), "utf8");
    // the build's server, as Vite writes it: "https://…".trim().replace(…) (src/studio/ai.ts AI_SERVER)
    found.server ||= js.match(/"(https:\/\/[^"]+)"\.trim\(\)\.replace\(/)?.[1] || "";
    found.analytics ||= /\bphc_[A-Za-z0-9]{20,}/.test(js);
  }
  return found;
}

/** The newest source file changed after the build (generated files left out: every build writes them again). */
export function newerSource(dir, root = process.cwd()) {
  const stamp = [".metadata_never_index", "manifest.json"].map((f) => join(dir, f)).find(existsSync);
  if (!stamp) return "";
  const built = statSync(stamp).mtimeMs;
  let newest = { at: built, file: "" };
  const look = (p) => {
    if (!existsSync(p)) return;
    const s = statSync(p);
    if (s.isDirectory()) { for (const n of readdirSync(p)) if (!n.startsWith(".") && n !== "node_modules") look(join(p, n)); return; }
    if (/\.generated\./.test(p) || !/\.(ts|tsx|js|mjs|css|html|json)$/.test(p)) return;
    if (s.mtimeMs > newest.at + 1000) newest = { at: s.mtimeMs, file: relative(root, p) };
  };
  for (const p of ["src", "public/manifest.json", "figma-plugin/src", "vite.config.ts"]) look(join(root, p));
  return newest.file;
}

export function testBuild({ local = false } = {}) {
  const name = process.env.SL_DIST || "dist-test";
  const dir = join(process.cwd(), name);
  const stop = (msg) => { console.error(msg); process.exit(1); };
  if (!existsSync(join(dir, "manifest.json"))) stop(`${name}/ is missing: run npm run build:test`);
  const live = liveSettings(dir);
  if (local && live.server) stop(`${name}/ sends AI and review requests to ${live.server}, not to this test's own server. Run npm run build:test and use dist-test/.`);
  if ((live.server || live.analytics) && process.env.SL_LIVE_BUILD !== "1") {
    const what = [live.server && `talks to ${live.server}`, live.analytics && "sends analytics"].filter(Boolean).join(" and ");
    stop(`${name}/ ${what}. Browser tests use dist-test/: run npm run build:test. (To load this build anyway, set SL_LIVE_BUILD=1.)`);
  }
  const newer = newerSource(dir);
  if (newer) stop(`${name}/ is older than ${newer}: run npm run build:test`);
  return dir;
}
