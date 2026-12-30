#!/usr/bin/env node
// Signs this computer in to a StyleLift account, for the exports that come with Pro and Team (React, Next.js, Elementor,
// Figma, whole sites). Run it once in a terminal: node sign-in.mjs   (node sign-in.mjs --out forgets the account)
// It isn't an MCP tool on purpose: the email and the code stay between you and StyleLift.
import { createInterface } from "node:readline/promises";
import { rmSync } from "node:fs";
import { StyleLift, accountFile } from "./driver.mjs";

if (process.argv.includes("--out")) {
  rmSync(accountFile(), { force: true });
  console.log("Signed out on this computer.");
  process.exit(0);
}
const rl = createInterface({ input: process.stdin, output: process.stdout });
const sl = new StyleLift();
let code = 0;
try {
  const email = (await rl.question("Email your StyleLift account is on: ")).trim();
  await sl.signIn(email);
  const digits = (await rl.question(`We sent a 6-digit code to ${email}. Code: `)).replace(/\D/g, "");
  const r = await sl.signIn(email, digits);
  console.log(r.paid ? "Signed in. Every export format is available. Restart the MCP server if it's running." : "Signed in. This account is on the Free plan: single pages as HTML. Plans: https://stylelift.org/pricing");
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  code = 1;
}
rl.close();
await sl.stop();
process.exit(code);
