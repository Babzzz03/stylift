// Whether a site's robots.txt lets StyleLift read a page, before it's added to the gallery in bulk.
// The rules for a "StyleLift" group if the site has one, else the "*" group; the longest matching rule wins, and Allow
// wins a tie (as search engines read it). No robots.txt, or one that can't be fetched (404, 403), means allowed;
// a server error means "try again later".

/** The rules that apply to `agent` in a robots.txt: [{ allow, path }]. */
export function rulesFor(text, agent = "stylelift") {
  const groups = [];
  let cur = null, lastWasAgent = false;
  for (const raw of String(text || "").split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase(), value = m[2].trim();
    if (key === "user-agent") {
      if (!lastWasAgent) groups.push((cur = { agents: [], rules: [] }));
      cur.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!cur) continue;
    if (key === "allow" || key === "disallow") cur.rules.push({ allow: key === "allow", path: value });
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== "*" && agent.includes(a)));
  const pick = mine.length ? mine : groups.filter((g) => g.agents.includes("*"));
  return pick.flatMap((g) => g.rules);
}

/** Does a rule's path ("/private", "/*.pdf$") match this path? */
function matches(rule, path) {
  if (!rule) return false;
  const re = new RegExp("^" + rule.split("*").map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*").replace(/\\\$$/, "$"));
  return re.test(path);
}

/** Allowed by these rules? (an empty Disallow allows everything) */
export function allowedBy(rules, path) {
  let best = null;
  for (const r of rules) {
    if (!r.path) continue; // "Disallow:" with nothing after it
    if (!matches(r.path, path)) continue;
    const len = r.path.replace(/\*/g, "").length;
    if (!best || len > best.len || (len === best.len && r.allow)) best = { len, allow: r.allow };
  }
  return best ? best.allow : true;
}

/** { ok: true } or { ok: false, reason } for one address. */
export async function robotsAllows(url, { agent = "stylelift", timeout = 8000, fetchImpl = fetch } = {}) {
  let u;
  try { u = new URL(url); } catch { return { ok: false, reason: "That isn't a web address." }; }
  let res;
  try {
    res = await fetchImpl(`${u.origin}/robots.txt`, { redirect: "follow", signal: AbortSignal.timeout(timeout), headers: { "user-agent": "StyleLift (+https://stylelift.org)" } });
  } catch {
    return { ok: true }; // unreachable robots.txt: the page itself will tell
  }
  if (res.status >= 500) return { ok: false, reason: `Its robots.txt answered ${res.status}; try again later.`, retry: true };
  if (!res.ok) return { ok: true };
  const text = (await res.text().catch(() => "")).slice(0, 500000);
  if (allowedBy(rulesFor(text, agent), u.pathname + u.search)) return { ok: true };
  return { ok: false, reason: "Its robots.txt asks bots not to read this page." };
}
