#!/usr/bin/env node
// Turns a folder made by scripts/make-kit.mjs into a built-in kit of the gallery: web/kits/<slug>/kit.json and its files.
//
//   node scripts/pack-kit.mjs <make-kit folder> <slug> <about.json>
//
// about.json: { title, tagline, category, tags, accent, order, featured, credit: { name, by, url, source, license,
// licenseUrl, note }, prompt: "…markdown…", guide: "…markdown…", access: { html: "free", react: "signin", … } }
// Access per file: free (anyone), signin (a free StyleLift account) or pro. The admin can change it later in /admin.
// (Kits added from the dashboard need none of this: this is for the ones that ship with the site.)
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [from, slug, aboutFile] = process.argv.slice(2);
if (!from || !slug || !aboutFile || !/^[a-z0-9-]+$/.test(slug)) { console.error("usage: node scripts/pack-kit.mjs <make-kit folder> <slug> <about.json>"); process.exit(1); }
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const about = JSON.parse(readFileSync(aboutFile, "utf8"));
const made = JSON.parse(readFileSync(join(from, "made.json"), "utf8"));
const to = join(root, "web", "kits", slug);
rmSync(to, { recursive: true, force: true });
mkdirSync(to, { recursive: true });

const access = { html: "free", react: "signin", nextjs: "signin", wordpress: "signin", figma: "signin", "design-md": "free", tokens: "free", tailwind: "free", css: "free", prompt: "free", guide: "free", ...(about.access || {}) };
const files = [];
const add = (src, kind, name, label) => {
  if (!existsSync(src)) return console.error(`  (no ${kind}: ${src})`);
  copyFileSync(src, join(to, name));
  files.push({ kind, name, ...(label ? { label } : {}), size: statSync(join(to, name)).size, ...(access[kind] ? { access: access[kind] } : {}) });
};
add(join(from, "html.zip"), "html", `${slug}-html.zip`);
add(join(from, "react.zip"), "react", `${slug}-react.zip`);
add(join(from, "nextjs.zip"), "nextjs", `${slug}-nextjs.zip`);
add(join(from, "wordpress-elementor.json"), "wordpress", `${slug}-wordpress-elementor.json`);
add(join(from, "figma.zip"), "figma", `${slug}-figma.zip`);
add(join(from, "DESIGN.md"), "design-md", `${slug}-DESIGN.md`);
add(join(from, "design-tokens.json"), "tokens", `${slug}-design-tokens.json`);
add(join(from, "tailwind-theme.css"), "tailwind", `${slug}-tailwind-theme.css`);
add(join(from, "variables.css"), "css", `${slug}-variables.css`);
if (about.prompt) { writeFileSync(join(from, "animation-prompt.md"), about.prompt.trim() + "\n"); add(join(from, "animation-prompt.md"), "prompt", `${slug}-animation-prompt.md`); }
if (about.guide) { writeFileSync(join(from, "guide.md"), about.guide.trim() + "\n"); add(join(from, "guide.md"), "guide", `${slug}-guide.md`); }
add(join(from, "preview.mp4"), "video", "preview.mp4");
add(join(from, "poster.jpg"), "poster", "poster.jpg");
for (const ext of [".png", ".jpg", ".webp"]) if (existsSync(join(from, "logo" + ext))) { add(join(from, "logo" + ext), "logo", "logo" + ext); break; }

const kit = {
  kind: "kit",
  title: about.title,
  tagline: about.tagline,
  category: about.category || "",
  tags: about.tags || [],
  accent: about.accent || "",
  order: about.order ?? 10,
  featured: !!about.featured,
  published: about.published !== false,
  credit: about.credit,
  made: {
    exports: Object.fromEntries(Object.entries(made.exports || {}).map(([f, v]) => [f, { seconds: v.seconds }])),
    design: Object.values(made.design || {}).reduce((n, d) => Math.max(n, d.seconds || 0), 0),
    at: new Date().toISOString().slice(0, 10),
  },
  createdAt: about.createdAt || new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  files,
};
writeFileSync(join(to, "kit.json"), JSON.stringify(kit, null, 2) + "\n");
const bytes = files.reduce((n, f) => n + f.size, 0);
console.log(`web/kits/${slug}: ${files.length} files, ${(bytes / 1e6).toFixed(1)} MB`);
