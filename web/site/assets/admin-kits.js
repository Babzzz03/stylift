// StyleLift admin, Kits tab: the gallery at /kits. Add a kit (every export of a page you may share) or a design
// system (any site: its design system and a picture, never its code), edit what its page says and who it credits,
// upload or link its files and choose which are free, free with sign-in or Pro, read a site's design system from its
// address, hide, restore or delete. Everything typed is put on the page as text, never as markup.
(() => {
  const root = document.querySelector("#tab-kits");
  if (!root) return;
  const $ = (s) => document.querySelector(s);
  const dialog = $("#kit"), body = $("#kit-body"), title = $("#kit-title"), kindLabel = $("#kit-kind"), say = $("#kit-status");
  const key = () => sessionStorage.getItem("stylelift-admin-key") || "";
  let data = null, open = "";

  const h = (tag, props = {}, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === "on") for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
      else if (k in el && k !== "list") el[k] = v;
      else el.setAttribute(k, v);
    }
    for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
    return el;
  };
  async function api(path, options = {}) {
    const r = await fetch(path, { ...options, headers: { ...(options.body ? { "content-type": "application/json" } : {}), authorization: `Bearer ${key()}` }, cache: "no-store" });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `Request failed (${r.status}).`);
    return d;
  }
  const post = (path, payload) => api(path, { method: "POST", body: JSON.stringify(payload || {}) });
  const size = (b) => (!b ? "—" : b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : b >= 1e6 ? `${b >= 1e7 ? Math.round(b / 1e6) : (b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
  const total = (o) => Object.values(o || {}).reduce((n, v) => n + Number(v || 0), 0);
  const ACCESS = [["free", "Free"], ["signin", "Free with sign-in"], ["pro", "Pro"]];
  const kitOf = (slug) => data?.kits.find((k) => k.slug === slug);
  // (a hidden entry's pictures come by a signed link: the public page doesn't serve them)
  const mediaUrl = (k, kind) => { const f = (k.files || []).find((x) => x.kind === kind); return !f ? "" : k.preview?.[kind] || `/kits/${k.slug}/media/${encodeURIComponent(f.id || f.name)}`; };
  const field = (label, input, hint) => h("label", { className: "field" }, h("span", {}, label), input, hint ? h("small", {}, hint) : null);
  const input = (value = "", props = {}) => h("input", { value: value ?? "", ...props });
  const area = (value = "", props = {}) => h("textarea", { value: value ?? "", ...props });
  const select = (value, options, props = {}) => { const s = h("select", props, options.map(([v, t]) => h("option", { value: v }, t))); s.value = value; return s; };
  const slugify = (t) => String(t).toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/[\s_]+/g, "-").replace(/-+/g, "-").slice(0, 60).replace(/^-|-$/g, "");

  // ── the list ──
  async function load() {
    const built = root.dataset.built === "1";
    if (!built) root.textContent = "Loading…";
    try { data = await api("/api/admin/kits"); }
    catch (e) { root.dataset.built = ""; root.replaceChildren(h("section", { className: "panel" }, h("div", { className: "toolbar" }, h("span", { className: "notice" }, e.message)))); return; }
    render(); // (the first time, it builds the tab and loads the queue)
    if (built) { loadBulk(); loadPublish(); }
    if (open && dialog.open) edit(open, true);
  }
  // what the table shows: a search, a filter, a page, and the rows ticked for a change to many at once
  const view = { q: "", filter: "all", page: 0, selected: new Set() };
  const PAGE = 50;
  const status = h("span", { className: "notice", role: "status" });
  const matches = (k) => {
    const f = view.filter, shown = k.published !== false && !k.deleted;
    if ((f === "shown" && !shown) || (f === "hidden" && shown) || (f === "style" && k.kind !== "style") || (f === "kit" && k.kind === "style") || (f === "bulk" && !k.bulk)) return false;
    if ((f === "ready" && !["ready", "unchecked"].includes(k.auto)) || (f === "look" && k.auto !== "look") || (f === "held" && k.auto !== "held")) return false;
    const q = view.q.trim().toLowerCase();
    return !q || [k.title, k.slug, k.category, k.credit?.url, k.credit?.name].some((v) => String(v || "").toLowerCase().includes(q));
  };
  const search = h("input", { type: "search", placeholder: "Search name, address or category", autocomplete: "off", on: { input: () => { view.q = search.value; view.page = 0; renderTable(); } } });
  const filter = select("all", [["all", "All"], ["shown", "Shown"], ["hidden", "Hidden"], ["style", "Design systems"], ["kit", "Full kits"], ["bulk", "Added in bulk"], ["ready", "Ready to publish"], ["look", "Needs a look"], ["held", "Kept hidden"]], { "aria-label": "Which kits", on: { change: () => { view.filter = filter.value; view.page = 0; renderTable(); } } });
  const picked = h("span", { className: "muted" });
  const many = async (action) => {
    const slugs = [...view.selected];
    if (!slugs.length) return;
    if (action === "delete" && !confirm(`Delete ${slugs.length} ${slugs.length === 1 ? "entry" : "entries"} and every file uploaded to them? Built-in kits are hidden instead. This can't be undone.`)) return;
    status.textContent = "Saving…";
    try { const d = await post("/api/admin/kits/many", { slugs, action }); data = d; view.selected.clear(); render(); loadPublish(); status.textContent = `${d.changed} ${action === "show" ? "shown" : action === "hide" ? "hidden" : "deleted"}.`; }
    catch (e) { status.textContent = e.message; }
  };
  const showBtn = h("button", { type: "button", className: "ghost", on: { click: () => many("show") } }, "Show");
  const hideBtn = h("button", { type: "button", className: "ghost", on: { click: () => many("hide") } }, "Hide");
  const delBtn = h("button", { type: "button", className: "danger", on: { click: () => many("delete") } }, "Delete");
  const tbody = h("tbody"), pager = h("div", { className: "pager" }), allBox = h("input", { type: "checkbox", "aria-label": "Tick every row on this page" });
  const statsBox = h("section", { className: "cards", "aria-label": "Kit totals" });
  const AUTO = { ready: ["Ready to publish", "queued"], unchecked: ["Ready to publish", "queued"], look: ["Needs a look", "failed"], held: ["Kept hidden", "skipped"] };

  function render() {
    const kits = data.kits;
    const views = kits.reduce((n, k) => n + (k.stats?.views || 0), 0), downloads = kits.reduce((n, k) => n + total(k.stats?.downloads), 0);
    const stat = (label, value, small) => h("div", { className: "stat" }, h("span", {}, label), h("strong", {}, value), h("small", {}, small || ""));
    statsBox.replaceChildren(
      stat("Kits", String(kits.filter((k) => k.published !== false && !k.deleted).length), `${kits.length} in all`),
      stat("Page views", views.toLocaleString(), "since the counter started"),
      stat("Downloads", downloads.toLocaleString(), "every file"),
      stat("Storage", data.storage ? (data.storage.bytes ? size(data.storage.bytes) : "0 MB") : "—", data.storage ? `${data.storage.files} uploaded files · ${data.storage.backend === "mongodb" ? "MongoDB" : "this server's disk"}` : "off"));
    if (root.dataset.built !== "1") {
      root.dataset.built = "1";
      root.replaceChildren(
        statsBox,
        bulkPanel(),
        publishPanel(),
        h("section", { className: "panel" },
          h("div", { className: "toolbar" },
            h("button", { type: "button", className: "refresh", on: { click: () => create("kit") } }, "New kit"),
            h("button", { type: "button", className: "ghost", on: { click: () => create("style") } }, "New design system"),
            h("a", { className: "ghost", href: "/kits", target: "_blank", rel: "noopener" }, "Open the gallery"),
            status),
          h("div", { className: "toolbar kits-filter" }, search, filter, h("span", { className: "kits-many" }, picked, showBtn, hideBtn, delBtn)),
          h("div", { className: "table-scroll" }, h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, allBox), ...["", "Kit", "Kind", "Files", "Views", "Downloads", "Shown", ""].map((t) => h("th", {}, t)))), tbody)),
          pager,
          h("div", { className: "footnote" },
            "A full kit is a page you're allowed to share with changes (an MIT or similar template, your own work, or a client's with their OK): every export, credited. ",
            "A design system can be any public site: only its colours, type and spacing and a picture of it, credited and linked. The server refuses code files on a design system. ",
            `Uploads up to ${size(data.maxBytes)} each; bigger files (or to save space) can be linked from Google Drive, Dropbox or R2 instead.`)),
      );
      allBox.addEventListener("change", () => { for (const k of pageRows()) allBox.checked ? view.selected.add(k.slug) : view.selected.delete(k.slug); renderTable(); });
      loadBulk();
      loadPublish();
    }
    renderTable();
  }
  const pageRows = () => data.kits.filter(matches).slice(view.page * PAGE, view.page * PAGE + PAGE);
  function renderTable() {
    const list = data.kits.filter(matches);
    const pages = Math.max(1, Math.ceil(list.length / PAGE));
    view.page = Math.min(view.page, pages - 1);
    for (const slug of [...view.selected]) if (!data.kits.some((k) => k.slug === slug)) view.selected.delete(slug);
    const rows = list.slice(view.page * PAGE, view.page * PAGE + PAGE).map((k) => {
      const poster = mediaUrl(k, "poster");
      const pub = h("input", { type: "checkbox", checked: k.published !== false && !k.deleted, disabled: !!k.deleted, "aria-label": `Show ${k.title} in the gallery`, on: { change: async (e) => {
        status.textContent = "Saving…";
        try { data = await post(`/api/admin/kits/${k.slug}`, { published: e.target.checked }); render(); loadPublish(); status.textContent = ""; }
        catch (err) { status.textContent = err.message; e.target.checked = !e.target.checked; }
      } } });
      const tick = h("input", { type: "checkbox", checked: view.selected.has(k.slug), "aria-label": `Tick ${k.title}`, on: { change: (e) => { e.target.checked ? view.selected.add(k.slug) : view.selected.delete(k.slug); renderPicked(); } } });
      return h("tr", {},
        h("td", {}, tick),
        h("td", {}, poster ? h("img", { className: "kit-thumb", src: poster, alt: "", loading: "lazy" }) : h("span", { className: "kit-thumb blank" })),
        h("td", {}, h("b", {}, k.title || k.slug), h("span", { className: "bits" }, `/kits/${k.slug}${k.builtin ? (k.edited ? " · built in, edited" : " · built in") : ""}${k.bulk ? " · added in bulk" : ""}${k.deleted ? " · hidden" : ""}`),
          AUTO[k.auto] ? h("span", { className: "auto" }, h("span", { className: `qstate ${AUTO[k.auto][1]}` }, AUTO[k.auto][0]), k.auto === "look" && k.why?.length ? h("span", { className: "bits warn" }, k.why.join(" ")) : null) : null),
        h("td", {}, k.kind === "style" ? "Design system" : "Full kit", h("span", { className: "bits" }, k.category || "")),
        h("td", {}, String((k.files || []).filter((f) => !data.kinds[f.kind]?.media).length)),
        h("td", {}, String(k.stats?.views || 0)),
        h("td", {}, String(total(k.stats?.downloads))),
        h("td", {}, h("label", { className: "switch" }, pub, h("i"))),
        h("td", {}, h("button", { type: "button", className: "ghost", on: { click: () => edit(k.slug) } }, k.deleted ? "Open" : "Edit")),
      );
    });
    tbody.replaceChildren(...(rows.length ? rows : [h("tr", {}, h("td", { colSpan: 9, className: "muted" }, data.kits.length ? "Nothing matches." : "No kits yet. Add the first one."))]));
    const from = list.length ? view.page * PAGE + 1 : 0, to = Math.min(list.length, (view.page + 1) * PAGE);
    pager.replaceChildren(h("span", {}, `${from}–${to} of ${list.length}`), h("div", {},
      h("button", { type: "button", disabled: view.page === 0, on: { click: () => { view.page--; renderTable(); } } }, "Previous"),
      h("button", { type: "button", disabled: view.page >= pages - 1, on: { click: () => { view.page++; renderTable(); } } }, "Next")));
    renderPicked();
  }
  function renderPicked() {
    const n = view.selected.size;
    picked.textContent = n ? `${n} ticked` : "Tick rows to show, hide or delete many";
    for (const b of [showBtn, hideBtn, delBtn]) b.disabled = !n;
    const onPage = pageRows();
    allBox.checked = onPage.length > 0 && onPage.every((k) => view.selected.has(k.slug));
  }

  // ── adding many sites: a queue worked through by the server or by `npm run bulk` on your computer ──
  let bulk = null, poll = 0;
  const bulkText = h("textarea", { rows: 5, spellcheck: false, placeholder: "https://linear.app, SaaS\nhttps://vercel.com, Developer tools\nstripe.com" });
  const bulkCat = input("", { placeholder: "Category for all of them (optional)", maxLength: 40 });
  const bulkSay = h("span", { className: "notice", role: "status" });
  const bulkBox = h("div", { className: "bulk-queue" });
  function bulkPanel() {
    const form = h("form", { className: "pform", on: { submit: async (e) => {
      e.preventDefault();
      if (!bulkText.value.trim()) return;
      bulkSay.textContent = "Adding…";
      try {
        bulk = await post("/api/admin/kits/bulk", { text: bulkText.value, category: bulkCat.value });
        const a = bulk.added;
        bulkSay.textContent = `${a.added} added to the queue${a.already ? `, ${a.already} already there or in the gallery` : ""}${a.bad.length ? `, ${a.bad.length} not an address (${a.bad.slice(0, 3).join(", ")})` : ""}.`;
        if (a.added) bulkText.value = "";
        renderBulk();
      } catch (err) { bulkSay.textContent = err.message; }
    } } },
      field("Addresses, one per line", bulkText, "A category after a comma is optional. Sites already in the gallery or the queue are left out."),
      h("div", { className: "inline" }, bulkCat, h("button", { type: "submit", className: "refresh" }, "Add to queue"), bulkSay));
    return h("section", { className: "panel bulk" },
      h("div", { className: "bulk-head" }, h("h2", {}, "Add many sites"), h("p", { className: "muted" }, "Each address becomes a design system entry: its DESIGN.md, tokens, Tailwind theme, CSS variables, a picture and its icon, credited to the site. They stay hidden until you show them, so you can check them and publish a few at a time.")),
      form, bulkBox);
  }
  async function loadBulk() {
    try { bulk = await api("/api/admin/kits/bulk"); } catch (e) { bulk = null; bulkBox.replaceChildren(h("p", { className: "muted" }, e.message)); return; }
    renderBulk();
  }
  const ago = (at) => { const s = Math.max(0, Math.round((Date.now() - Date.parse(at)) / 1000)); return s < 60 ? `${s} s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 172800 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`; };
  const LABEL = { queued: "Waiting", running: "Reading…", done: "Added", failed: "Failed", skipped: "Skipped" };
  function renderBulk() {
    clearTimeout(poll);
    if (!bulk) return;
    const c = bulk.counts;
    const act = async (path, payload, done) => { bulkSay.textContent = "Saving…"; try { bulk = await post(path, payload); renderBulk(); bulkSay.textContent = done || ""; } catch (e) { bulkSay.textContent = e.message; } };
    const computerOn = bulk.computer?.seen && Date.now() - Date.parse(bulk.computer.seen) < 90000;
    const chip = (n, label, cls) => h("span", { className: `qchip ${cls}` }, h("b", {}, String(n)), ` ${label}`);
    const st = bulk.storage, room = st.limit && bulk.perSite ? Math.max(0, Math.floor((st.limit - st.bytes) / bulk.perSite)) : 0;
    const command = "npm run bulk";
    const rows = bulk.items.map((x) => h("tr", { className: `q-${x.status}` },
      h("td", {}, h("b", {}, x.url.replace(/^https?:\/\//, "").replace(/\/$/, "")), h("span", { className: "bits" }, [x.category, x.by && x.status !== "queued" ? (x.by === "computer" ? "your computer" : "the server") : "", x.at ? ago(x.at) : ""].filter(Boolean).join(" · "))),
      h("td", {}, h("span", { className: `qstate ${x.status}` }, LABEL[x.status] || x.status), x.error ? h("span", { className: "bits warn" }, x.error) : null),
      h("td", {}, x.slug ? h("button", { type: "button", className: "ghost", on: { click: () => { const k = kitOf(x.slug); if (k) edit(x.slug); else load(); } } }, "Open") : ""),
      h("td", {}, ["failed", "skipped", "done"].includes(x.status) ? h("button", { type: "button", className: "ghost", on: { click: () => act(`/api/admin/kits/bulk/${x.id}`, { action: "retry" }, x.status === "done" ? "It'll be read again." : "Back in the queue.") } }, x.status === "done" ? "Read again" : "Retry") : null,
        x.status !== "running" ? h("button", { type: "button", className: "ghost", on: { click: () => act(`/api/admin/kits/bulk/${x.id}`, { action: "remove" }) } }, "Remove") : null)));
    bulkBox.replaceChildren(...[
      bulk.total ? h("div", { className: "qchips" }, chip(c.queued, "waiting", "queued"), chip(c.running, "reading", "running"), chip(c.done, "added", "done"), chip(c.failed, "failed", "failed"), chip(c.skipped, "skipped", "skipped")) : h("p", { className: "muted" }, "The queue is empty."),
      bulk.note ? h("p", { className: "bits warn" }, bulk.note) : null,
      h("div", { className: "bulk-ways" },
        h("div", { className: "way" }, h("b", {}, "On the server"),
          h("small", {}, bulk.server ? "The hosted browser reads one site at a time (about 20 to 40 seconds each, using Browserless time). Keep this page open on Render's free plan, or it may go to sleep." : "Needs BROWSERLESS_TOKEN on the server."),
          h("div", { className: "acts" }, bulk.run
            ? h("button", { type: "button", className: "ghost", on: { click: () => act("/api/admin/kits/bulk/run", { run: false }, "Paused after the one it's reading.") } }, "Pause")
            : h("button", { type: "button", className: "refresh", disabled: !bulk.server || !c.queued, on: { click: () => act("/api/admin/kits/bulk/run", { run: true }, "Started.") } }, "Start on the server"))),
        h("div", { className: "way" }, h("b", {}, "On your computer"),
          h("small", {}, "Uses Chrome on your computer: no Browserless time, and it doesn't matter if Render sleeps. In the StyleLift folder, run:"),
          h("div", { className: "acts" }, h("code", { className: "cmd" }, command), h("button", { type: "button", className: "ghost", on: { click: () => { navigator.clipboard?.writeText(command); bulkSay.textContent = "Copied."; } } }, "Copy")),
          h("small", { className: computerOn ? "bits ok" : "bits" }, bulk.computer?.seen ? `${computerOn ? "Working" : "Last heard from"} ${bulk.computer.name ? `(${bulk.computer.name}) ` : ""}${ago(bulk.computer.seen)}.` : "It reads STYLELIFT_ADMIN_KEY from .env.local, so the key stays on your computer."))),
      h("p", { className: "muted bulk-store" }, `Storage used: ${st.bytes ? size(st.bytes) : "none yet"}${st.limit ? ` of ${size(st.limit)} (the queue stops before it's full)` : ""}${bulk.perSite ? ` · about ${size(bulk.perSite)} a site${room ? ` · room for about ${room.toLocaleString()} more` : ""}` : ""}.${bulk.robots ? " Sites whose robots.txt asks bots not to read the page are skipped." : ""}`),
      bulk.total ? h("div", { className: "table-scroll" }, h("table", { className: "mini" }, h("thead", {}, h("tr", {}, ...["Address", "Status", "", ""].map((t) => h("th", {}, t)))), h("tbody", {}, rows))) : null,
      bulk.total > bulk.items.length ? h("p", { className: "muted" }, `Showing ${bulk.items.length} of ${bulk.total}.`) : null,
      bulk.total ? h("div", { className: "acts" },
        c.failed ? h("button", { type: "button", className: "ghost", on: { click: () => act("/api/admin/kits/bulk/retry", {}, "Failed ones are back in the queue.") } }, "Retry the failed ones") : null,
        c.done ? h("button", { type: "button", className: "ghost", on: { click: () => act("/api/admin/kits/bulk/clear", { which: "done" }, "Cleared. The entries stay in the table below.") } }, "Clear the added ones") : null,
        c.failed + c.skipped ? h("button", { type: "button", className: "ghost", on: { click: () => act("/api/admin/kits/bulk/clear", { which: "failed" }) } }, "Clear failed and skipped") : null,
        c.queued ? h("button", { type: "button", className: "danger", on: { click: () => { if (confirm(`Take the ${c.queued} waiting addresses out of the queue?`)) act("/api/admin/kits/bulk/clear", { which: "queued" }); } } }, "Empty the queue") : null) : null,
    ].filter(Boolean));
    // while something is being read, the queue and the table keep up by themselves
    if (c.running || (c.queued && (bulk.run || computerOn))) poll = setTimeout(async () => {
      if (root.hidden || !root.isConnected) return;
      const before = bulk.counts.done + bulk.counts.failed + bulk.counts.skipped;
      await loadBulk();
      if (bulk && bulk.counts.done + bulk.counts.failed + bulk.counts.skipped !== before) { try { data = await api("/api/admin/kits"); render(); loadPublish(); } catch {} }
    }, 4000);
  }

  // ── publishing a few a day: the hidden entries added in bulk go live gradually, each one checked first ──
  let pub = null;
  const pubOn = h("input", { type: "checkbox", "aria-label": "Publish automatically" });
  const pubDay = h("input", { type: "number", min: 1, max: 50, step: 1, value: 5, "aria-label": "How many a day", className: "pub-day" });
  const pubSay = h("span", { className: "notice", role: "status" });
  const pubLabel = h("b", { className: "pub-label" }, "Off");
  const pubBox = h("div", { className: "pub-state" });
  const savePub = async (payload, done) => {
    pubSay.textContent = "Saving…";
    try { pub = await post("/api/admin/kits/publish", payload); renderPublish(); pubSay.textContent = done || ""; setTimeout(() => { loadPublish(); load(); }, 1500); }
    catch (e) { pubSay.textContent = e.message; renderPublish(); }
  };
  pubOn.addEventListener("change", () => savePub({ on: pubOn.checked, perDay: Number(pubDay.value) }, pubOn.checked ? "On. The first one goes live now, the rest through the day." : "Off. Nothing more is shown by itself."));
  pubDay.addEventListener("change", () => savePub({ perDay: Number(pubDay.value) }, "Saved."));
  const pubNow = h("button", { type: "button", className: "ghost", on: { click: async () => {
    pubSay.textContent = "Publishing…";
    try { pub = await post("/api/admin/kits/publish/next"); renderPublish(); pubSay.textContent = `Shown: /kits/${pub.slug}`; data = await api("/api/admin/kits"); render(); }
    catch (e) { pubSay.textContent = e.message; }
  } } }, "Publish the next one now");
  function publishPanel() {
    return h("section", { className: "panel bulk pub" },
      h("div", { className: "bulk-head" }, h("h2", {}, "Publish automatically"), h("p", { className: "muted" }, "Shows a few of the hidden entries added in bulk each day, oldest first, so the gallery grows steadily. Each one is checked first: one that looks like a block, sign in or error page, has an empty picture, too little measured or opened another site waits for you. Entries you hide are never shown by this.")),
      h("div", { className: "inline pub-ctrl" }, h("label", { className: "switch" }, pubOn, h("i")), pubLabel, h("label", { className: "pub-per" }, pubDay, " a day"), pubNow, pubSay),
      pubBox);
  }
  async function loadPublish() {
    try { pub = await api("/api/admin/kits/publish"); } catch (e) { pub = null; pubBox.replaceChildren(h("p", { className: "muted" }, e.message)); return; }
    renderPublish();
  }
  const at = (iso) => new Date(iso).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" });
  function renderPublish() {
    if (!pub) return;
    pubOn.checked = pub.on;
    if (document.activeElement !== pubDay) pubDay.value = pub.perDay;
    pubLabel.textContent = pub.on ? "On" : "Off";
    const c = pub.counts, ready = c.ready + c.unchecked;
    pubNow.disabled = !ready;
    // a count opens the table on those entries
    const chip = (n, label, cls, f) => h("button", { type: "button", className: `qchip ${cls}`, disabled: !n, on: { click: () => { filter.value = f; view.filter = f; view.page = 0; renderTable(); tbody.closest("section")?.scrollIntoView({ behavior: "smooth", block: "start" }); } } }, h("b", {}, String(n)), ` ${label}`);
    pubBox.replaceChildren(...[
      h("div", { className: "qchips" }, chip(ready, "ready", "queued", "ready"), chip(c.look, c.look === 1 ? "needs a look" : "need a look", "failed", "look"), chip(c.held, "kept hidden", "skipped", "held"), chip(c.shown, "shown", "done", "bulk")),
      h("p", { className: "muted" }, pub.on
        ? `${pub.next ? `Next one about ${at(pub.next)}` : "Nothing waiting"} · ${pub.today} shown today, up to ${pub.perDay} a day · ${pub.total.toLocaleString()} shown this way so far. It runs while the server is awake; any visit wakes it.`
        : `Off.${ready ? ` At ${pub.perDay} a day, the ${ready.toLocaleString()} ready ${ready === 1 ? "entry takes" : "entries take"} about ${Math.max(1, Math.ceil(ready / pub.perDay)).toLocaleString()} ${Math.ceil(ready / pub.perDay) === 1 ? "day" : "days"}.` : ""}`),
      pub.note ? h("p", { className: "bits warn" }, pub.note) : null,
      pub.announce
        ? (pub.told ? h("p", { className: pub.told.ok ? "bits ok" : "bits warn" }, `Bing and the other IndexNow search engines were told about the last ${pub.told.n === 1 ? "page" : `${pub.told.n} pages`} ${ago(pub.told.at)} (${pub.told.status || (pub.told.ok ? "accepted" : "not accepted")}).`) : h("p", { className: "bits" }, "Each page is sent to Bing and the other IndexNow search engines as it goes live."))
        : h("p", { className: "bits" }, "With INDEXNOW_KEY set on Render, each page is also sent to Bing as it goes live."),
      pub.recent.length ? h("p", { className: "pub-recent" }, h("span", { className: "muted" }, "Lately shown: "), ...pub.recent.flatMap((r, i) => [i ? ", " : "", h("a", { href: `/kits/${r.slug}`, target: "_blank", rel: "noopener" }, r.title || r.slug), h("span", { className: "muted" }, ` ${ago(r.at)}`)])) : null,
    ].filter(Boolean));
  }

  // ── a new kit ──
  function create(kind) {
    open = "";
    title.textContent = kind === "style" ? "New design system" : "New kit";
    kindLabel.textContent = kind === "style" ? "Design system" : "Full kit";
    $("#kit-view").hidden = true;
    say.textContent = "";
    const name = input("", { placeholder: kind === "style" ? "Linear" : "Acme SaaS", maxLength: 80, required: true });
    const slug = input("", { placeholder: "acme-saas", maxLength: 60, pattern: "[a-z0-9-]+", required: true });
    let touched = false;
    name.addEventListener("input", () => { if (!touched) slug.value = slugify(name.value); });
    slug.addEventListener("input", () => { touched = true; });
    const url = input("", { type: "url", placeholder: "https://…" });
    const extractNote = kind === "style" ? (data.extract ? "StyleLift reads its design system, a picture and its icon from this address (about 30 seconds)." : "Extract needs the hosted browser (BROWSERLESS_TOKEN on the server); you can upload the files by hand instead.") : "The original's address, for the credit.";
    const form = h("form", { className: "pform", on: { submit: async (e) => {
      e.preventDefault();
      say.textContent = "Adding…";
      try {
        const s = slug.value.trim();
        const credit = url.value ? { name: name.value.trim(), url: url.value.trim() } : undefined;
        data = await post("/api/admin/kits", { slug: s, title: name.value.trim(), kind, published: false, ...(credit ? { credit } : {}) });
        render();
        if (kind === "style" && url.value && data.extract) {
          say.textContent = "Added. Reading its design system (about 30 seconds)…";
          try { data = await post(`/api/admin/kits/${s}/extract`, { url: url.value.trim() }); render(); say.textContent = "Done. Check it, then tick Shown to put it in the gallery."; }
          catch (err) { say.textContent = `Added, but Extract didn't work: ${err.message}`; }
        } else say.textContent = "Added. Fill it in and upload its files, then tick Shown to put it in the gallery.";
        edit(s, true);
      } catch (err) { say.textContent = err.message; }
    } } },
      h("div", { className: "grid2" }, field("Name", name), field("Address", slug, "/kits/<this>: lower-case letters, numbers and dashes")),
      field(kind === "style" ? "The site's address" : "The original's address (optional)", url, extractNote),
      h("div", { className: "acts" }, h("button", { type: "submit", className: "refresh" }, kind === "style" && data.extract ? "Add and extract" : "Add")));
    body.replaceChildren(h("section", {}, form));
    if (!dialog.open) dialog.showModal();
    name.focus();
  }

  // ── one kit ──
  function edit(slug, keepStatus = false) {
    const k = kitOf(slug);
    if (!k) return;
    open = slug;
    if (!keepStatus) say.textContent = "";
    title.textContent = k.title || k.slug;
    kindLabel.textContent = `${k.kind === "style" ? "Design system" : "Full kit"}${k.builtin ? " · built in" : ""}`;
    const view = $("#kit-view");
    view.hidden = false;
    view.href = `/kits/${k.slug}`;
    const act = async (path, payload, done, confirmText) => {
      if (confirmText && !confirm(confirmText)) return;
      say.textContent = "Saving…";
      try { data = await post(`/api/admin/kits/${k.slug}${path}`, payload); render(); if (kitOf(k.slug)) edit(k.slug, true); else dialog.close(); say.textContent = done || "Saved."; }
      catch (e) { say.textContent = e.message; }
    };

    // details
    const c = k.credit || {};
    const f = {
      title: input(k.title, { maxLength: 80 }), tagline: area(k.tagline, { maxLength: 200, rows: 2 }), category: input(k.category, { maxLength: 40, placeholder: "SaaS, Agency, Portfolio…" }),
      tags: input((k.tags || []).join(", "), { placeholder: "Dark, Startup" }), accent: input(k.accent || "#6e8bff", { type: "color" }), order: input(String(k.order ?? 10), { type: "number", min: "0", max: "999" }),
      kind: select(k.kind === "style" ? "style" : "kit", [["kit", "Full kit"], ["style", "Design system"]]),
      published: h("input", { type: "checkbox", checked: k.published !== false }), featured: h("input", { type: "checkbox", checked: !!k.featured }),
      name: input(c.name, { maxLength: 80 }), by: input(c.by, { maxLength: 160, placeholder: "Designer and developer" }), url: input(c.url, { type: "url", placeholder: "https://…" }),
      source: input(c.source, { type: "url", placeholder: "https://github.com/…" }), license: input(c.license, { maxLength: 60, placeholder: "MIT" }), licenseUrl: input(c.licenseUrl, { type: "url" }),
      note: area(c.note, { maxLength: 400, rows: 2, placeholder: "Sample content to swap before publishing…" }),
      prompt: area(k.prompt, { rows: 6, placeholder: "How the page moves, as a prompt for AI tools (Markdown)" }), guide: area(k.guide, { rows: 6, placeholder: "How to use the kit (Markdown)" }),
    };
    const details = h("form", { className: "pform", on: { submit: (e) => {
      e.preventDefault();
      act("", {
        title: f.title.value, tagline: f.tagline.value, category: f.category.value, tags: f.tags.value, accent: f.accent.value, order: Number(f.order.value), kind: f.kind.value,
        published: f.published.checked, featured: f.featured.checked, prompt: f.prompt.value, guide: f.guide.value,
        credit: { name: f.name.value, by: f.by.value, url: f.url.value, source: f.source.value, license: f.license.value, licenseUrl: f.licenseUrl.value, note: f.note.value },
      }, "Saved. The page shows it now.");
    } } },
      h("div", { className: "grid2" }, field("Name", f.title), field("Kind", f.kind, "A design system never offers code files")),
      field("One line about it", f.tagline),
      h("div", { className: "grid2" }, field("Category", f.category), field("Tags", f.tags, "Comma separated")),
      h("div", { className: "grid2" }, field("Accent colour", f.accent, "The glow behind its preview"), field("Order", f.order, "Lower comes first")),
      h("div", { className: "inline" }, h("label", { className: "check" }, f.published, " Shown in the gallery"), h("label", { className: "check" }, f.featured, " Featured")),
      h("h3", {}, "Credit"),
      h("div", { className: "grid2" }, field("Original name", f.name), field("Made by", f.by)),
      h("div", { className: "grid2" }, field("Original's address", f.url), field("Source code", f.source)),
      h("div", { className: "grid2" }, field("License", f.license, "MIT, Apache 2.0, CC BY… (full kits)"), field("License link", f.licenseUrl)),
      field("Note on the page", f.note),
      h("h3", {}, "Words"),
      field("Animation prompt", f.prompt), field("Guide", f.guide),
      h("div", { className: "acts" }, h("button", { type: "submit", className: "refresh" }, "Save")));

    // files
    const kinds = Object.entries(data.kinds).filter(([kind, v]) => !v.media && !(k.kind === "style" && v.code));
    const fileRows = (k.files || []).map((x) => {
      const media = data.kinds[x.kind]?.media;
      const access = media ? h("span", { className: "muted" }, "Shown on the page") : select(x.access || "free", ACCESS, { on: { change: (e) => act(`/files/${encodeURIComponent(x.id || x.name)}`, { access: e.target.value }) } });
      return h("tr", {},
        h("td", {}, h("b", {}, x.label || data.kinds[x.kind]?.label || x.kind), h("span", { className: "bits" }, `${x.name}${x.source === "link" ? " · linked" : x.source === "repo" ? " · ships with the site" : ""}`)),
        h("td", {}, data.kinds[x.kind]?.label || x.kind),
        h("td", {}, access),
        h("td", {}, size(x.size)),
        h("td", {}, String(k.stats?.downloads?.[x.id || x.name] || (media ? "" : 0))),
        h("td", {}, h("button", { type: "button", className: "danger", on: { click: () => act(`/files/${encodeURIComponent(x.id || x.name)}`, { remove: true }, "Removed.", `Remove ${x.label || x.name}?`) } }, "Remove")));
    });
    const up = {
      kind: select(kinds[0]?.[0] || "other", kinds.map(([v, d]) => [v, d.label])), access: select("free", ACCESS), label: input("", { placeholder: "Label (optional)", maxLength: 80 }),
      file: h("input", { type: "file", required: true }), bar: h("progress", { max: 100, value: 0, hidden: true }),
    };
    const upload = (file, kind, access, label, bar) => new Promise((resolve, reject) => {
      const q = new URLSearchParams({ kind, access, name: file.name, ...(label ? { label } : {}) });
      const x = new XMLHttpRequest();
      x.open("PUT", `/api/admin/kits/${k.slug}/files?${q}`);
      x.setRequestHeader("authorization", `Bearer ${key()}`);
      x.upload.onprogress = (e) => { if (e.lengthComputable && bar) { bar.hidden = false; bar.value = Math.round((e.loaded / e.total) * 100); say.textContent = `Uploading ${file.name}: ${bar.value}%`; } };
      x.onload = () => { let d = {}; try { d = JSON.parse(x.responseText); } catch {} x.status < 300 ? resolve(d) : reject(new Error(d.error || `Upload failed (${x.status}).`)); };
      x.onerror = () => reject(new Error("The upload was cut off. Check your connection and try again."));
      x.send(file);
    });
    const doUpload = async (file, kind, access, label, bar) => {
      if (file.size > data.maxBytes) { say.textContent = `That file is ${size(file.size)}; the limit is ${size(data.maxBytes)}. Link it instead.`; return; }
      try { data = await upload(file, kind, access, label, bar); render(); edit(k.slug, true); say.textContent = `Uploaded ${file.name}.`; }
      catch (e) { say.textContent = e.message; if (bar) bar.hidden = true; }
    };
    const uploadForm = h("form", { className: "inline", on: { submit: (e) => { e.preventDefault(); const file = up.file.files[0]; if (file) doUpload(file, up.kind.value, up.access.value, up.label.value.trim(), up.bar); } } },
      up.kind, up.access, up.label, up.file, h("button", { type: "submit", className: "ghost" }, "Upload"), up.bar);
    const ln = { kind: select(kinds[0]?.[0] || "other", kinds.map(([v, d]) => [v, d.label])), access: select("free", ACCESS), label: input("", { placeholder: "Label (optional)", maxLength: 80 }), url: input("", { type: "url", placeholder: "https://… (a direct download link)", required: true }), mb: input("", { type: "number", min: "0", step: "0.1", placeholder: "Size in MB" }) };
    const linkForm = h("form", { className: "inline", on: { submit: (e) => { e.preventDefault(); act("/files", { kind: ln.kind.value, access: ln.access.value, label: ln.label.value.trim(), url: ln.url.value.trim(), size: Math.round(Number(ln.mb.value || 0) * 1e6) }, "Linked."); } } },
      ln.kind, ln.access, ln.label, ln.url, ln.mb, h("button", { type: "submit", className: "ghost" }, "Add link"));

    // video, picture and logo
    const mediaRow = (kind, label, accept, hint) => {
      const current = mediaUrl(k, kind);
      const file = h("input", { type: "file", accept });
      const bar = h("progress", { max: 100, value: 0, hidden: true });
      return h("div", { className: "media-row" },
        h("div", { className: "media-prev" }, current ? (kind === "video" ? h("video", { src: current, muted: true, loop: true, playsInline: true, controls: true, preload: "metadata" }) : h("img", { src: current, alt: "" })) : h("span", { className: "muted" }, "None yet")),
        h("div", {}, h("b", {}, label), h("small", { className: "bits" }, hint),
          h("form", { className: "inline", on: { submit: (e) => { e.preventDefault(); if (file.files[0]) doUpload(file.files[0], kind, "free", label, bar); } } }, file, h("button", { type: "submit", className: "ghost" }, current ? "Replace" : "Upload"), bar)));
    };

    // extract
    const exUrl = input(c.url || "", { type: "url", placeholder: "https://…" });
    const extract = h("form", { className: "inline", on: { submit: async (e) => {
      e.preventDefault();
      say.textContent = "Reading its design system in the hosted browser (about 30 seconds)…";
      try { data = await post(`/api/admin/kits/${k.slug}/extract`, { url: exUrl.value.trim() }); render(); edit(k.slug, true); say.textContent = "Done: DESIGN.md, tokens, Tailwind, CSS variables and a picture are on the page now."; }
      catch (err) { say.textContent = err.message; }
    } } }, exUrl, h("button", { type: "submit", className: "ghost", disabled: !data.extract }, "Extract"));

    // what StyleLift did (shown on the page, with each step's time)
    const ex = k.made?.exports || {};
    const t = Object.fromEntries(["html", "react", "nextjs", "elementor", "figma"].map((x) => [x, input(ex[x]?.seconds || ex[x === "elementor" ? "wordpress" : x]?.seconds || "", { type: "number", min: "0", placeholder: "s" })]));
    const design = input(k.made?.design || "", { type: "number", min: "0", placeholder: "s" });
    const madeNote = input(k.made?.note || "", { maxLength: 400, placeholder: "Optional line under the steps" });
    const made = h("form", { className: "pform", on: { submit: (e) => {
      e.preventDefault();
      act("", { made: { exports: Object.fromEntries(Object.entries(t).filter(([, i]) => Number(i.value) > 0).map(([x, i]) => [x, { seconds: Number(i.value) }])), design: Number(design.value || 0), note: madeNote.value, at: new Date().toISOString().slice(0, 10) } });
    } } },
      h("div", { className: "times" }, field("HTML", t.html), field("React", t.react), field("Next.js", t.nextjs), field("WordPress", t.elementor), field("Figma", t.figma), field("Design system", design)),
      field("Note", madeNote),
      h("div", { className: "acts" }, h("button", { type: "submit", className: "ghost" }, "Save times")));

    const danger = h("div", { className: "acts" },
      k.builtin && k.edited ? h("button", { type: "button", className: "ghost", on: { click: () => act("", { action: "restore" }, "Back to the built-in version.", "Undo your changes and go back to the kit as it ships with the site? Files you uploaded to it are deleted.") } }, "Restore built-in version") : null,
      k.deleted ? h("button", { type: "button", className: "ghost", on: { click: () => act("", { action: "restore" }, "It's back in the gallery.") } }, "Bring it back") : null,
      !k.deleted ? h("button", { type: "button", className: "danger", on: { click: () => act("", { action: "delete" }, k.builtin ? "Hidden." : "Deleted.", k.builtin ? `Hide ${k.title}? It ships with the site, so it's hidden rather than deleted; you can bring it back.` : `Delete ${k.title} and every file uploaded to it? This can't be undone.`) } }, k.builtin ? "Hide this kit" : "Delete this kit") : null);

    body.replaceChildren(
      h("section", {}, h("h3", {}, "Page"), details),
      h("section", {}, h("h3", {}, "Files"),
        h("div", { className: "table-scroll" }, h("table", { className: "mini" }, h("thead", {}, h("tr", {}, ...["File", "Kind", "Who can download", "Size", "Downloads", ""].map((x) => h("th", {}, x)))), h("tbody", {}, fileRows.length ? fileRows : [h("tr", {}, h("td", { colSpan: 6, className: "muted" }, "No files yet."))]))),
        h("p", { className: "muted" }, "Upload a file"), uploadForm,
        h("p", { className: "muted" }, "Or link one kept elsewhere (Google Drive, Dropbox, R2): visitors are sent to it after the same checks"), linkForm),
      h("section", {}, h("h3", {}, "Preview"),
        mediaRow("video", "Video", "video/mp4,video/webm", "A short scroll through the page, MP4, about 20 seconds, 1280 wide. Plays on the card and the page."),
        mediaRow("poster", "Picture", "image/jpeg,image/png,image/webp", "The top of the page, 1280 × 800. The card and share picture."),
        mediaRow("logo", "Logo", "image/png,image/jpeg,image/webp", "The original's mark, square, for the credit.")),
      h("section", {}, h("h3", {}, "Read a design system from a site"),
        h("p", { className: "muted" }, data.extract ? "StyleLift opens the address in the hosted browser and writes its DESIGN.md, tokens, Tailwind theme and CSS variables, and takes a picture and its icon. Existing ones are replaced." : "Needs BROWSERLESS_TOKEN on the server. Without it, upload the files StyleLift's panel makes (DESIGN.md and the rest) above."),
        extract),
      h("section", {}, h("h3", {}, "Extracted and made by StyleLift"), h("p", { className: "muted" }, "How long each step took, in seconds. The page shows them as a timeline with the total."), made),
      h("section", {}, h("h3", {}, k.builtin ? "Hide or restore" : "Delete"), danger),
    );
    if (!dialog.open) dialog.showModal();
  }

  $("#kit-close").addEventListener("click", () => { dialog.close(); open = ""; });
  dialog.addEventListener("click", (e) => { if (e.target === dialog) { dialog.close(); open = ""; } });
  window.StyleLiftAdminKits = { load };
})();
