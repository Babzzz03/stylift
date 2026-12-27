// Checks a built extension folder against the Chrome Web Store's rules before it is zipped and uploaded — each of
// these refused or would have refused a real upload: two files named manifest.json anywhere in the package, a
// manifest description over 132 characters, a file the manifest names that isn't there, names starting with "_".
// Also: the build settings the release needs made it into the code (the server address, the support address,
// analytics), and no server secret from .env.local did. Values are never printed — only their names.
//
//   import { checkPackage, readEnvFile } from "./release-checks.mjs";
//   const { errors, warnings, manifest } = checkPackage("dist", { expect: { NAME: value }, secrets: { NAME: value } });
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

/** Every file under a folder, as forward-slash paths relative to it. */
export function listFiles(root) {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      const st = statSync(p);
      if (st.isDirectory()) walk(p);
      else out.push(relative(root, p).split(sep).join("/"));
    }
  };
  walk(root);
  return out.sort();
}

/** KEY=value lines of an env file (comments and blank lines skipped; surrounding quotes taken off). */
export function readEnvFile(path) {
  const env = {};
  if (!existsSync(path)) return env;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!m || line.trim().startsWith("#")) continue;
    env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  return env;
}

/** The server-only values of an env file worth looking for in a build: not VITE_ (those are meant for the build),
 *  not public by nature (public keys, client ids, hosts, regions, database names, sender addresses), not short,
 *  not a plain web address without credentials, and not equal to a VITE_ value (a token that's public anyway). */
export function serverSecrets(env) {
  const shipped = new Set(Object.entries(env).filter(([k]) => k.startsWith("VITE_")).map(([, v]) => v));
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    if (k.startsWith("VITE_") || /PUBLIC|CLIENT_ID|HOST|REGION|DATABASE|_FROM$|_URL$/.test(k)) continue;
    if (!v || v.length < 12 || shipped.has(v) || /^(true|false|\d+)$/i.test(v)) continue;
    if (/^https?:\/\//.test(v) && !v.includes("@")) continue;
    out[k] = v;
  }
  return out;
}

// well-known secret formats, wherever they came from
const SECRET_PATTERNS = [
  ["a Stripe secret key", /\b[sr]k_(live|test)_[A-Za-z0-9]{10,}/],
  ["a Stripe webhook secret", /\bwhsec_[A-Za-z0-9]{20,}/],
  ["a Paystack secret key", /\bsk_(live|test)_[a-f0-9]{30,}/],
  ["a GitHub token", /\b(ghp|gho|ghs|ghu)_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{30,}/],
  ["a Slack token", /\bxox[abp]-[A-Za-z0-9-]{10,}/],
  ["an AWS access key", /\bAKIA[0-9A-Z]{16}\b/],
  ["a private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["an AI API key (sk-…)", /\bsk-[A-Za-z0-9]{32,}\b/],
  ["a MongoDB address with a password", /mongodb(\+srv)?:\/\/[^\s"'`/:@]+:[^\s"'`@]+@/],
];

const pngSize = (buf) => (buf.length >= 24 && buf.toString("ascii", 1, 4) === "PNG" ? [buf.readUInt32BE(16), buf.readUInt32BE(20)] : null);

/**
 * @param {string} dir the built extension (the folder whose contents become the zip)
 * @param {{ expect?: Record<string,string>, secrets?: Record<string,string> }} opts
 *   expect: build settings whose values must appear in the code; secrets: values that must not appear anywhere
 */
export function checkPackage(dir, opts = {}) {
  const errors = [], warnings = [];
  const files = listFiles(dir);
  const has = (p) => files.includes(String(p).replace(/^\.?\//, ""));

  // one manifest.json, at the root (the store reads every file of that name, in any folder)
  const manifests = files.filter((f) => f.split("/").pop() === "manifest.json");
  if (!manifests.includes("manifest.json")) errors.push("There's no manifest.json at the root of the package.");
  const extra = manifests.filter((f) => f !== "manifest.json");
  if (extra.length) errors.push(`The store refuses more than one file named manifest.json: also ${extra.join(", ")}.`);

  let manifest = null;
  if (has("manifest.json")) {
    try {
      manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
    } catch (e) {
      errors.push(`manifest.json isn't valid JSON: ${e.message}`);
    }
  }
  if (manifest) {
    const m = manifest;
    if (m.manifest_version !== 3) errors.push(`manifest_version is ${m.manifest_version}; the store takes 3.`);
    const i18n = (s) => typeof s === "string" && /^__MSG_.+__$/.test(s);
    if (!m.name) errors.push("The manifest has no name.");
    else if (!i18n(m.name) && m.name.length > 75) errors.push(`The name is ${m.name.length} characters; the limit is 75.`);
    if (m.short_name && !i18n(m.short_name) && m.short_name.length > 12) errors.push(`short_name is ${m.short_name.length} characters; the limit is 12.`);
    if (!m.description) errors.push("The manifest has no description (the store shows it as the summary).");
    else if (!i18n(m.description) && m.description.length > 132) errors.push(`The description is ${m.description.length} characters; the store's limit is 132.`);
    // 1 to 4 numbers 0–65535, no leading zeros
    const v = String(m.version || "");
    if (!/^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){0,3}$/.test(v) || v.split(".").some((n) => Number(n) > 65535)) errors.push(`The version "${v}" isn't 1 to 4 numbers (0 to 65535) with dots.`);

    // icons: a 128 px one for the store, each the size it says
    const icons = m.icons || {};
    if (!icons["128"]) errors.push("The manifest has no 128 px icon (the store needs one).");
    for (const [size, p] of Object.entries(icons)) {
      if (!has(p)) { errors.push(`Icon ${size} (${p}) isn't in the package.`); continue; }
      const wh = pngSize(readFileSync(join(dir, p)));
      if (!wh) warnings.push(`Icon ${size} (${p}) isn't a PNG.`);
      else if (wh[0] !== Number(size) || wh[1] !== Number(size)) errors.push(`Icon ${size} (${p}) is ${wh[0]}×${wh[1]}.`);
    }

    // every file the manifest names is in the package
    const named = [];
    const add = (p, what) => { if (typeof p === "string" && p && !/^https?:/.test(p)) named.push([p, what]); };
    const di = m.action?.default_icon;
    if (typeof di === "string") add(di, "action icon");
    else if (di) for (const p of Object.values(di)) add(p, "action icon");
    add(m.action?.default_popup, "popup");
    add(m.background?.service_worker, "service worker");
    add(m.side_panel?.default_path, "side panel");
    add(m.options_page, "options page");
    add(m.options_ui?.page, "options page");
    add(m.devtools_page, "devtools page");
    for (const p of m.sandbox?.pages || []) add(p, "sandboxed page");
    for (const cs of m.content_scripts || []) for (const p of [...(cs.js || []), ...(cs.css || [])]) add(p, "content script");
    for (const p of Object.values(m.chrome_url_overrides || {})) add(p, "page override");
    for (const war of m.web_accessible_resources || []) for (const p of war.resources || []) if (!p.includes("*")) add(p, "web accessible resource");
    for (const [p, what] of named) if (!has(p)) errors.push(`The manifest's ${what} ${p} isn't in the package.`);
  }

  // names Chrome reserves, and files that shouldn't ship
  for (const f of files) {
    const parts = f.split("/");
    if (parts.some((s) => s.startsWith("_") && s !== "_locales")) errors.push(`Chrome reserves names starting with "_": ${f}`);
    else if (parts.some((s) => s.startsWith("."))) warnings.push(`A hidden file would ship: ${f}`);
    else if (f.endsWith(".map")) warnings.push(`A source map would ship: ${f}`);
  }
  const bytes = files.reduce((n, f) => n + statSync(join(dir, f)).size, 0);
  if (bytes > 100e6) warnings.push(`The package is ${(bytes / 1e6).toFixed(0)} MB.`);

  // the build settings the release needs are in the code, and no secret is anywhere in the package
  const code = files.filter((f) => /\.(m?js|html|json|css)$/.test(f)).map((f) => [f, readFileSync(join(dir, f), "utf8")]);
  for (const [name, value] of Object.entries(opts.expect || {})) {
    if (!value) errors.push(`${name} isn't set for this build.`);
    else if (!code.some(([, t]) => t.includes(value))) errors.push(`${name} isn't in the build (built without it?).`);
  }
  const texts = files.map((f) => [f, readFileSync(join(dir, f)).toString("latin1")]);
  for (const [name, value] of Object.entries(opts.secrets || {})) {
    const at = texts.find(([, t]) => t.includes(value));
    if (at) errors.push(`The value of ${name} (a server secret from .env.local) is in ${at[0]}.`);
  }
  for (const [what, re] of SECRET_PATTERNS) {
    const at = texts.find(([, t]) => re.test(t));
    if (at) errors.push(`Something that looks like ${what} is in ${at[0]}.`);
  }
  return { errors, warnings, manifest, files, bytes };
}

/** Compare dotted versions: -1, 0 or 1. */
export function compareVersions(a, b) {
  const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

/** The next version: patch / minor / major from the current one (three numbers). */
export function bumpVersion(v, kind) {
  const [a = 0, b = 0, c = 0] = String(v).split(".").map(Number);
  if (kind === "major") return `${a + 1}.0.0`;
  if (kind === "minor") return `${a}.${b + 1}.0`;
  if (kind === "patch") return `${a}.${b}.${c + 1}`;
  throw new Error(`--bump takes patch, minor or major (not "${kind}").`);
}
