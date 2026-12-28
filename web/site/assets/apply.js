// The partner application (/partners/apply): a creator tells us where people follow them and applies. A scout's link
// (?via=<code>, scouts.mjs) puts the scout's name on the form and marks the application as theirs; the visit is counted
// once per browser tab. The form posts to /api/scouts/apply; what it answers is put on the page as text.
(() => {
  const form = document.getElementById("apply");
  if (!form) return;
  const done = document.getElementById("apply-done"), error = document.getElementById("apply-error"), via = document.getElementById("apply-via");
  const code = (new URLSearchParams(location.search).get("via") || "").trim().toLowerCase();
  const post = (path, body) => fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  let scout = "";
  if (/^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/.test(code)) {
    const key = `sl-scout-visit:${code}`;
    const seen = sessionStorage.getItem(key) === "1";
    (seen ? fetch(`/api/scouts/check?code=${encodeURIComponent(code)}`) : post("/api/scouts/visit", { code }))
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d?.ok || !d.name) return;
        scout = code;
        sessionStorage.setItem(key, "1");
        via.querySelector("span").textContent = `${d.name} introduced you to StyleLift.`;
        via.hidden = false;
      })
      .catch(() => {});
  }
  const say = (text) => { error.textContent = text; error.hidden = !text; };
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    say("");
    const field = (name) => form.elements.namedItem(name);
    for (const name of ["name", "email", "where"]) {
      const el = field(name);
      if (!el.value.trim() || !el.checkValidity()) {
        el.focus();
        say(name === "email" ? "Enter an email we can reply to." : name === "name" ? "Tell us your name." : "Tell us where people follow you.");
        return;
      }
    }
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      const body = Object.fromEntries(["name", "email", "where", "audience", "note", "company"].map((k) => [k, field(k).value]));
      const r = await post("/api/scouts/apply", { ...body, via: scout });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "That didn't go through. Please try again.");
      done.querySelector("h2").textContent = `Thanks${d.name ? `, ${d.name}` : ""}. Your application is in.`;
      form.hidden = true;
      done.hidden = false;
      done.focus({ preventScroll: true });
      done.scrollIntoView({ block: "nearest", behavior: "smooth" });
    } catch (err) {
      say(err instanceof TypeError ? "That didn't reach us. Check your connection and try again." : err.message);
    } finally { button.disabled = false; }
  });
})();
