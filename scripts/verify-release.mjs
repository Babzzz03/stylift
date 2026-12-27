// The release checks (scripts/release-checks.mjs) on small packages made here: a good one passes, and each problem
// the Chrome Web Store refused (or would refuse) is caught — without printing any secret's value.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { bumpVersion, checkPackage, compareVersions, readEnvFile, serverSecrets } from "./release-checks.mjs";

let passed = 0, failed = 0;
const ok = (cond, name) => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed++; console.log(`  ✗ ${name}`); } };
const root = mkdtempSync(join(tmpdir(), "sl-release-test-"));

// a PNG's first bytes: signature + IHDR with its width and height (all the checks read)
const png = (w, h) => { const b = Buffer.alloc(33); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0); b.writeUInt32BE(13, 8); b.write("IHDR", 12, "ascii"); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b; };
const SECRET = "deepseek-not-a-real-key-0123456789abcdef";
const manifest = (over = {}) => ({
  manifest_version: 3, name: "StyleLift", version: "0.2.1",
  description: "Turn a web page into clean, editable HTML, React, Next.js or Figma, animations included. Prototype faster, learn from great design.",
  action: { default_title: "Open StyleLift panel", default_icon: { 16: "icons/icon-16.png", 48: "icons/icon-48.png" } },
  background: { service_worker: "background.js", type: "module" },
  side_panel: { default_path: "src/panel/index.html" },
  sandbox: { pages: ["sl-preview.html"] },
  icons: { 16: "icons/icon-16.png", 48: "icons/icon-48.png", 128: "icons/icon-128.png" },
  ...over,
});
let n = 0;
/** a package folder: the good one, changed by `files` (path → contents, null removes) and `over` (manifest keys) */
function pkg(files = {}, over = {}) {
  const d = join(root, `p${++n}`);
  const all = {
    "manifest.json": JSON.stringify(manifest(over), null, 2),
    "icons/icon-16.png": png(16, 16), "icons/icon-48.png": png(48, 48), "icons/icon-128.png": png(128, 128),
    "background.js": "self.x=1",
    "src/panel/index.html": "<script src=../../assets/panel.js></script>",
    "sl-preview.html": "<p>preview</p>",
    "assets/panel.js": 'const API="https://stylelift.org",MAIL="help@example.org";',
    ...files,
  };
  for (const [p, c] of Object.entries(all)) {
    if (c === null) continue;
    mkdirSync(dirname(join(d, p)), { recursive: true });
    writeFileSync(join(d, p), c);
  }
  return d;
}
const check = (d, o) => checkPackage(d, { expect: { VITE_STYLELIFT_API: "https://stylelift.org", VITE_SUPPORT_EMAIL: "help@example.org" }, secrets: { DEEPSEEK_API_KEY: SECRET }, ...o });
const errs = (r) => r.errors.join(" | ");

console.log("Release checks");
{ const r = check(pkg()); ok(r.errors.length === 0 && r.warnings.length === 0, `a good package passes (${errs(r) || "no errors"})`); }
{ const r = check(pkg({ "figma-plugin/manifest.json": "{}" })); ok(/more than one file named manifest\.json: also figma-plugin\/manifest\.json/.test(errs(r)), `a second manifest.json in a folder is caught (${errs(r)})`); }
{ const r = check(pkg({ "figma-plugin/figma-manifest.json": "{}" })); ok(r.errors.length === 0, "…a file only ending in manifest.json is fine"); }
{ const r = check(pkg({}, { description: "x".repeat(175) })); ok(/description is 175 characters; the store's limit is 132/.test(errs(r)), `a description over 132 characters is caught (${errs(r)})`); }
{ const r = check(pkg({}, { description: "x".repeat(132) })); ok(r.errors.length === 0, "…132 characters is fine"); }
{ const r = check(pkg({}, { name: "n".repeat(76) })); ok(/name is 76 characters/.test(errs(r)), "a name over 75 characters is caught"); }
{ const r = check(pkg({ "src/panel/index.html": null })); ok(/side panel src\/panel\/index\.html isn't in the package/.test(errs(r)), `a file the manifest names that isn't there is caught (${errs(r)})`); }
{ const r = check(pkg({ "sl-preview.html": null })); ok(/sandboxed page sl-preview\.html/.test(errs(r)), "…a sandboxed page too"); }
{ const r = check(pkg({ "_3d/island.js": "x" })); ok(/reserves names starting with "_": _3d\/island\.js/.test(errs(r)), `a name starting with "_" is caught (${errs(r)})`); }
{ const r = check(pkg({ "_locales/en/messages.json": "{}" })); ok(r.errors.length === 0, "…_locales is allowed"); }
{ const r = check(pkg({ "icons/icon-128.png": png(64, 64) })); ok(/Icon 128 \(icons\/icon-128\.png\) is 64×64/.test(errs(r)), "an icon of the wrong size is caught"); }
{ const r = check(pkg({}, { icons: { 16: "icons/icon-16.png" } })); ok(/no 128 px icon/.test(errs(r)), "a missing 128 px icon is caught"); }
{ const r = check(pkg({}, { version: "0.02.0" })); ok(/version "0\.02\.0"/.test(errs(r)), "a version with a leading zero is caught"); }
{ const r = check(pkg({}, { version: "1.2.3.4" })); ok(r.errors.length === 0, "…four numbers is fine"); }
{ const r = check(pkg({}, { manifest_version: 2 })); ok(/manifest_version is 2/.test(errs(r)), "manifest version 2 is caught"); }
{ const r = check(pkg({ "assets/panel.js": 'const API="https://stylelift.org";' })); ok(/VITE_SUPPORT_EMAIL isn't in the build/.test(errs(r)), `a build setting missing from the code is caught (${errs(r)})`); }
{ const r = check(pkg(), { expect: { VITE_SUPPORT_EMAIL: "" } }); ok(/VITE_SUPPORT_EMAIL isn't set/.test(errs(r)), "…and one not set at all"); }
{ const r = check(pkg({ "assets/chunk.js": `const k="${SECRET}";` })); ok(/value of DEEPSEEK_API_KEY \(a server secret from \.env\.local\) is in assets\/chunk\.js/.test(errs(r)) && !errs(r).includes(SECRET), `a server secret in the build is caught, by name only (${errs(r)})`); }
{ const r = check(pkg({ "assets/pay.js": 'const s="sk_live_abcdefghijklmnop1234";' })); ok(/looks like a Stripe secret key is in assets\/pay\.js/.test(errs(r)) && !errs(r).includes("sk_live_abc"), "a Stripe secret key is caught by its look"); }
{ const r = check(pkg({ "assets/db.js": 'const u="mongodb+srv://admin:hunter22@cluster0.example.net/x";' })); ok(/MongoDB address with a password/.test(errs(r)), "a database address with a password is caught"); }
{ const r = check(pkg({ "assets/k.pem": "-----BEGIN RSA PRIVATE KEY-----\nabc" })); ok(/private key/.test(errs(r)), "a private key is caught"); }
{ const r = check(pkg({ ".DS_Store": "x", "assets/panel.js.map": "{}" })); ok(r.errors.length === 0 && r.warnings.length === 2, `a hidden file and a source map are warned about (${r.warnings.join(" | ")})`); }

console.log("Settings and versions");
{
  const d = join(root, "env"); mkdirSync(d);
  writeFileSync(join(d, ".env.local"), [
    "# comment", "", `DEEPSEEK_API_KEY=${SECRET}`, 'MONGODB_URI="mongodb+srv://u:pass-word-123@c.example.net/db"', "PAYSTACK_LIVE_PUBLIC_KEY=pk_live_abcdefghijklmnopqrstuvwxyz",
    "GOOGLE_CLIENT_ID=123-abc.apps.googleusercontent.com", "POSTHOG_PROJECT_TOKEN=phc_sharedsharedshared123", "VITE_POSTHOG_PROJECT_TOKEN=phc_sharedsharedshared123",
    "STYLELIFT_API_BASE=https://stylelift.org/api/x", "SHORT=abc", "VITE_SUPPORT_EMAIL=help@example.org",
  ].join("\n"));
  const env = readEnvFile(join(d, ".env.local"));
  ok(env.MONGODB_URI === "mongodb+srv://u:pass-word-123@c.example.net/db" && !("# comment" in env), "an env file is read (quotes taken off, comments skipped)");
  const s = Object.keys(serverSecrets(env)).sort().join(",");
  ok(s === "DEEPSEEK_API_KEY,MONGODB_URI", `only server secrets are looked for: not VITE_ ones, public keys, client ids, a token shared with the build, plain addresses or short values (${s})`);
}
ok(bumpVersion("0.2.0", "patch") === "0.2.1" && bumpVersion("0.2.9", "minor") === "0.3.0" && bumpVersion("0.9.3", "major") === "1.0.0", "versions bump");
ok(compareVersions("0.2.10", "0.2.9") === 1 && compareVersions("0.2", "0.2.0") === 0 && compareVersions("0.1.9", "0.2.0") === -1, "versions compare by number, not text");
{ let threw = false; try { bumpVersion("0.2.0", "huge"); } catch { threw = true; } ok(threw, "an unknown bump is refused"); }

rmSync(root, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
