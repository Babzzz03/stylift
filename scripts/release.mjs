// Builds the Chrome Web Store package — from committed code only, checked against the store's rules before you
// upload it.
//
//   npm run release                      rebuild the current version from HEAD (it must be pushed)
//   npm run release -- --bump patch      0.2.0 → 0.2.1: writes the version, commits "Release 0.2.1", builds that
//   npm run release -- --version 0.3.0   the same, to a version you name
//   npm run release -- --check <zip|dir> only check a package that exists already
//
// Other options: --ref <commit> (build another commit), --out <file.zip> (default: ~/Desktop/
// stylelift-<version>-chrome-web-store.zip), --skip-tests (skip npm test), --allow-unpushed.
//
// How it builds: a clean checkout of the commit in a temporary folder (so nothing uncommitted ships), with this
// folder's node_modules and the VITE_ settings of .env.local (analytics, support address), the server address
// forced to https://stylelift.org and the Paystack test switch off. Then npm test, the store checks
// (scripts/release-checks.mjs) on the build AND on the zip as written. Nothing is uploaded or pushed: it prints
// what to do next.
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { bumpVersion, checkPackage, compareVersions, readEnvFile, serverSecrets } from "./release-checks.mjs";

const API = "https://stylelift.org";
const ROOT = resolve(new URL("..", import.meta.url).pathname);
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const flag = (name) => args.includes(name);
const git = (...a) => execFileSync("git", a, { cwd: ROOT, encoding: "utf8" }).trim();
const say = (s = "") => console.log(s);
// (thrown, not exited: the clean checkout is removed on the way out, in finally)
class Stop extends Error {}
const fail = (s) => { throw new Stop(s); };
const env = readEnvFile(join(ROOT, ".env.local"));
// what the release build must carry (names → values; the values are never printed)
const expectations = () => ({
  VITE_STYLELIFT_API: API,
  VITE_SUPPORT_EMAIL: env.VITE_SUPPORT_EMAIL || "",
  VITE_POSTHOG_PROJECT_TOKEN: env.VITE_POSTHOG_PROJECT_TOKEN || "",
  VITE_POSTHOG_HOST: env.VITE_POSTHOG_HOST || "",
});

function report(title, r) {
  say(`\n${title}`);
  for (const w of r.warnings) say(`  ! ${w}`);
  for (const e of r.errors) say(`  ✗ ${e}`);
  if (!r.errors.length) say(`  ✓ ${r.files.length} files, ${(r.bytes / 1e6).toFixed(1)} MB: manifest ${r.manifest?.version}, description ${r.manifest?.description?.length} characters, one manifest.json, every file it names, no reserved names, build settings in, no secrets`);
  return r.errors.length === 0;
}
const unzipTo = (zip) => {
  const d = mkdtempSync(join(tmpdir(), "sl-release-zip-"));
  execFileSync("unzip", ["-q", zip, "-d", d]);
  return d;
};

async function main() {
  // ── only checking a package ────────────────────────────────────────────────────────────────────────────────────
  if (flag("--check")) {
    const target = resolve(opt("--check") || "");
    if (!existsSync(target)) fail(`No such file or folder: ${target}`);
    const dir = statSync(target).isDirectory() ? target : unzipTo(target);
    const ok = report(`Checking ${target}`, checkPackage(dir, { expect: expectations(), secrets: serverSecrets(env) }));
    if (dir !== target) rmSync(dir, { recursive: true, force: true });
    process.exit(ok ? 0 : 1);
  }

  // ── the version ────────────────────────────────────────────────────────────────────────────────────────────────
  for (const name of ["VITE_SUPPORT_EMAIL", "VITE_POSTHOG_PROJECT_TOKEN", "VITE_POSTHOG_HOST"])
    if (!env[name]) fail(`${name} isn't in .env.local: the release needs it (see scripts/release.mjs).`);
  git("fetch", "origin", "-q");
  const manifestPath = join(ROOT, "public/manifest.json");
  const current = JSON.parse(readFileSync(manifestPath, "utf8")).version;
  const target = opt("--version") || (opt("--bump") ? bumpVersion(current, opt("--bump")) : null);
  let ref = opt("--ref") || "HEAD";
  let madeCommit = false;
  if (target) {
    if (opt("--ref")) fail("--ref can't be used with --bump / --version (the new version is committed on top of HEAD).");
    if (compareVersions(target, current) <= 0) fail(`The new version must be above ${current} (the store refuses a version it has seen).`);
    if (git("status", "--porcelain", "--untracked-files=no")) fail("There are uncommitted changes. Commit or stash them first: the release commit must hold only the version.");
    if (git("rev-parse", "--abbrev-ref", "HEAD") !== "main") fail("Releases are made from main.");
    if (Number(git("rev-list", "--count", "HEAD..origin/main"))) fail("main is behind origin/main: pull first.");
    if (Number(git("rev-list", "--count", "origin/main..HEAD"))) fail("main has commits that aren't pushed: push them first, so the release commit is the only new one.");
    // the version, in the three places it's written (text replaced in place: the files keep their formatting)
    const setVersion = (file, re) => {
      const p = join(ROOT, file);
      const s = readFileSync(p, "utf8");
      const t = s.replace(re, (m, a, v, b) => (v === current ? a + target + b : m));
      if (t === s) fail(`Couldn't find version ${current} in ${file}.`);
      writeFileSync(p, t);
    };
    setVersion("public/manifest.json", /^(\s*"version"\s*:\s*")([^"]+)(")/m);
    setVersion("package.json", /^(\s*"version"\s*:\s*")([^"]+)(")/m);
    // package-lock.json: the top level and packages[""] (the first two "version" lines), not the dependencies'
    {
      const p = join(ROOT, "package-lock.json");
      let n = 0;
      const s = readFileSync(p, "utf8");
      const t = s.replace(/^(\s*"version"\s*:\s*")([^"]+)(")/gm, (m, a, v, b) => (n++ < 2 && v === current ? a + target + b : m));
      if (n < 2 || t === s) fail(`Couldn't find version ${current} at the top of package-lock.json.`);
      writeFileSync(p, t);
    }
    git("add", "public/manifest.json", "package.json", "package-lock.json");
    git("commit", "-q", "-m", `Release ${target}`);
    madeCommit = true;
    ref = "HEAD";
    say(`Committed "Release ${target}" (${git("rev-parse", "--short", "HEAD")}). Not pushed yet.`);
  } else if (!flag("--allow-unpushed")) {
    try {
      execFileSync("git", ["merge-base", "--is-ancestor", ref, "origin/main"], { cwd: ROOT });
    } catch {
      fail(`${ref} isn't on origin/main yet: push it first (or --allow-unpushed for a test build).`);
    }
  }
  const sha = git("rev-parse", "--short", ref);

  // ── a clean checkout, built ────────────────────────────────────────────────────────────────────────────────────
  const work = mkdtempSync(join(tmpdir(), "sl-release-"));
  const tree = join(work, "tree");
  const log = join(work, "build.log");
  let ok = false;
  let out = "";
  const run = (what, cmd, a, extraEnv = {}) => {
    say(`${what}…`);
    const r = spawnSync(cmd, a, { cwd: tree, env: { ...process.env, ...extraEnv }, encoding: "utf8", maxBuffer: 256e6 });
    appendFileSync(log, `\n$ ${cmd} ${a.join(" ")}\n${r.stdout || ""}${r.stderr || ""}`);
    if (r.status !== 0) {
      say(String((r.stdout || "") + (r.stderr || "")).split("\n").filter(Boolean).slice(-25).join("\n"));
      fail(`${what} failed (full log: ${log}).`);
    }
    return r.stdout || "";
  };
  try {
    git("worktree", "add", "-q", "--detach", tree, ref);
    symlinkSync(join(ROOT, "node_modules"), join(tree, "node_modules"));
    for (const sub of ["figma-plugin", "mcp-server"]) if (existsSync(join(ROOT, sub, "node_modules")) && existsSync(join(tree, sub))) symlinkSync(join(ROOT, sub, "node_modules"), join(tree, sub, "node_modules"));
    const version = JSON.parse(readFileSync(join(tree, "public/manifest.json"), "utf8")).version;
    say(`Building StyleLift ${version} from ${sha} in a clean checkout`);
    const buildEnv = Object.fromEntries(Object.entries(env).filter(([k]) => k.startsWith("VITE_")));
    Object.assign(buildEnv, { VITE_STYLELIFT_API: API, VITE_STYLELIFT_PAYSTACK_TEST: "" });
    run("Building", "npm", ["run", "build"], buildEnv);
    if (!flag("--skip-tests")) run("Testing (npm test)", "npm", ["test"], { MONGODB_URI: "" });

    const dist = join(tree, "dist");
    if (!report("Checking the build", checkPackage(dist, { expect: expectations(), secrets: serverSecrets(env) }))) fail("The build doesn't pass the store checks: nothing was zipped.");

    // the zip: the contents of dist/, manifest at the root, no Finder litter
    const desk = join(homedir(), "Desktop");
    out = resolve(opt("--out") || join(existsSync(desk) ? desk : ROOT, `stylelift-${version}-chrome-web-store.zip`));
    const replaced = existsSync(out);
    rmSync(out, { force: true });
    execFileSync("zip", ["-q", "-r", "-X", out, ".", "-x", "*.DS_Store", "-x", "__MACOSX/*"], { cwd: dist });
    // …and checked again as written, the way the store will open it
    const back = unzipTo(out);
    const zr = checkPackage(back, { expect: expectations(), secrets: serverSecrets(env) });
    rmSync(back, { recursive: true, force: true });
    if (!report(`Checking the zip as written${replaced ? " (replaced the one there)" : ""}`, zr)) {
      rmSync(out, { force: true });
      fail("The zip doesn't pass the store checks: removed it.");
    }
    ok = true;
    say(`\n✓ StyleLift ${version} (${sha}) → ${out} (${(statSync(out).size / 1e6).toFixed(1)} MB)`);
    say("\nNext:");
    if (madeCommit) say(`  1. Push the release commit: git push origin main`);
    say(`  ${madeCommit ? 2 : 1}. Chrome Web Store dashboard → StyleLift → Package → Upload new package → ${basename(out)}`);
    say(`  ${madeCommit ? 3 : 2}. Submit for review`);
  } finally {
    try { git("worktree", "remove", "--force", tree); } catch { /* gone already */ }
    try { git("worktree", "prune"); } catch { /* nothing to prune */ }
    if (ok) rmSync(work, { recursive: true, force: true });
    else {
      say(`(the build log stays at ${log})`);
      // (it only holds the version: the tree had no other changes when it was made)
      if (madeCommit) say(`The "Release" commit is still on main, not pushed. To undo it: git reset --hard HEAD~1`);
    }
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(`\n✗ ${e instanceof Stop ? e.message : e?.stack || e}`);
    process.exit(1);
  },
);
