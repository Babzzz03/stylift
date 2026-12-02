// StyleLift review links: the review page. The shared page sits in a sandbox (/r/<id>/<n>, with review-frame.js in
// it); this page sizes it to Desktop, Tablet or Phone, draws a numbered pin for each comment where it was made, and
// keeps the list of comments. Press Comment (or C), click anything on the page, write, post.
(() => {
  const id = document.body.dataset.review;
  if (!id) return;
  const $ = (s, r = document) => r.querySelector(s);
  const frame = $(".rv-canvas iframe");
  const canvas = $(".rv-canvas");
  const scaler = $(".rv-scaler");
  const pinsEl = $(".rv-pins");
  const list = $("[data-list]");
  const form = $("[data-form]");
  const toggle = $("[data-comment]");
  const pagesEl = $(".rv-pages");
  const store = { get: (k) => { try { return localStorage.getItem(k) || ""; } catch { return ""; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
  const S = { data: null, page: 0, width: 1440, picking: false, pick: null, showDone: false, ready: false, focus: "", k: 1 };

  // ── talking to the page in the sandbox ──
  const tell = (m) => frame.contentWindow && frame.contentWindow.postMessage(Object.assign({ sl: "review" }, m), "*");
  addEventListener("message", (e) => {
    const m = e.data;
    if (e.source !== frame.contentWindow || !m || m.sl !== "review") return;
    if (m.type === "ready") { S.ready = true; tell({ type: "mode", on: S.picking }); sendPins(); }
    else if (m.type === "pick" && S.picking) startComment(m);
    else if (m.type === "where") placePins(m.pins || []);
    else if (m.type === "key") key(m.key);
  });
  const shown = () => (S.data ? S.data.comments.filter((c) => c.page === S.page && (S.showDone || !c.done)) : []);
  function sendPins() {
    if (!S.ready) return;
    const pins = shown().filter((c) => c.layer).map((c) => ({ id: c.id, layer: c.layer, rx: c.rx, ry: c.ry }));
    if (S.pick) pins.push({ id: "new", layer: S.pick.layer, rx: S.pick.rx, ry: S.pick.ry });
    tell({ type: "pins", pins });
  }
  function placePins(where) {
    const h = frame.clientHeight;
    const have = new Map([...pinsEl.children].map((p) => [p.dataset.id, p]));
    for (const w of where) {
      const c = w.id === "new" ? { n: "+", id: "new" } : S.data.comments.find((x) => x.id === w.id);
      if (!c) continue;
      let pin = have.get(w.id);
      have.delete(w.id);
      if (!pin) {
        pin = document.createElement("button");
        pin.type = "button";
        pin.className = "rv-pin";
        pin.dataset.id = w.id;
        pin.addEventListener("click", () => w.id !== "new" && focusComment(w.id, false));
        pinsEl.append(pin);
      }
      pin.textContent = c.n;
      pin.setAttribute("aria-label", w.id === "new" ? "New comment" : `Comment ${c.n}`);
      pin.classList.toggle("new", w.id === "new");
      pin.classList.toggle("done", !!c.done);
      pin.classList.toggle("on", S.focus === w.id);
      pin.hidden = !!w.gone || w.y < -8 || w.y > h + 8;
      pin.style.left = `${w.x}px`;
      pin.style.top = `${w.y}px`;
    }
    for (const p of have.values()) p.remove();
  }

  // ── size: the page at its real width, scaled down to fit ──
  function fit() {
    const avail = canvas.clientWidth, tall = canvas.clientHeight;
    S.k = Math.min(1, avail / S.width);
    frame.style.width = `${S.width}px`;
    frame.style.height = `${Math.round(tall / S.k)}px`;
    scaler.style.width = `${S.width}px`;
    scaler.style.transform = `scale(${S.k})`;
    scaler.style.setProperty("--k", S.k);
    canvas.classList.toggle("fits", S.k >= 1);
  }
  function setWidth(w) {
    S.width = w;
    for (const b of document.querySelectorAll(".rv-sizes button")) b.setAttribute("aria-checked", String(Number(b.dataset.width) === w));
    fit();
  }
  for (const b of document.querySelectorAll(".rv-sizes button")) b.addEventListener("click", () => setWidth(Number(b.dataset.width)));
  addEventListener("resize", fit);

  // ── commenting ──
  function setPicking(on) {
    S.picking = on;
    toggle.setAttribute("aria-pressed", String(on));
    $("[data-hint]").hidden = !on;
    tell({ type: "mode", on });
    if (!on && !S.pick) form.hidden = true;
  }
  toggle.addEventListener("click", () => setPicking(!S.picking));
  function startComment(m) {
    S.pick = { layer: m.layer, rx: m.rx, ry: m.ry, label: m.label || "", width: m.width || S.width };
    $("[data-on]").textContent = m.label ? `On “${m.label}”` : "On this part of the page";
    form.hidden = false;
    $("[data-error]").hidden = true;
    form.elements.name.value ||= store.get("sl-review-name");
    sendPins();
    setTimeout(() => form.elements.text.focus(), 30);
  }
  function stopComment() {
    S.pick = null;
    form.hidden = true;
    form.reset();
    sendPins();
  }
  $("[data-cancel]").addEventListener("click", () => { stopComment(); setPicking(false); });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!S.pick) return;
    const post = $(".rv-post");
    post.disabled = true;
    const name = form.elements.name.value.trim();
    store.set("sl-review-name", name);
    try {
      const r = await fetch(`/api/review/${id}/comments`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, text: form.elements.text.value, page: S.page, layer: S.pick.layer, rx: S.pick.rx, ry: S.pick.ry, width: S.pick.width, label: S.pick.label }) });
      const c = await r.json();
      if (!r.ok) throw new Error(c.error || "That didn't post. Please try again.");
      S.data.comments.push(c);
      S.focus = c.id;
      stopComment();
      setPicking(false);
      render();
    } catch (err) {
      const el = $("[data-error]");
      el.textContent = err.message;
      el.hidden = false;
    } finally {
      post.disabled = false;
    }
  });
  form.elements.text.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) form.requestSubmit();
    if (e.key === "Escape") { stopComment(); setPicking(false); }
  });
  function key(k) {
    if (k === "Escape") { if (S.pick) stopComment(); setPicking(false); }
    else if (k.toLowerCase() === "c") setPicking(!S.picking);
  }
  addEventListener("keydown", (e) => {
    if (/input|textarea|select/i.test(e.target.localName) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "Escape" || e.key.toLowerCase() === "c") { e.preventDefault(); key(e.key); }
  });

  // ── the list ──
  const ago = (t) => {
    const s = Math.max(1, Math.round((Date.now() - t) / 1000));
    const [n, u] = s < 60 ? [s, "second"] : s < 3600 ? [Math.round(s / 60), "minute"] : s < 86400 ? [Math.round(s / 3600), "hour"] : [Math.round(s / 86400), "day"];
    return `${n} ${u}${n === 1 ? "" : "s"} ago`;
  };
  const sizeOf = (w) => (w >= 1100 ? 1440 : w >= 600 ? 810 : 390);
  function focusComment(cid, move = true) {
    const c = S.data.comments.find((x) => x.id === cid);
    if (!c) return;
    S.focus = cid;
    if (c.page !== S.page) openPage(c.page);
    if (move && sizeOf(c.width) !== S.width) setWidth(sizeOf(c.width)); // where it was written: the layer may only show at that size
    if (c.layer) tell({ type: "show", layer: c.layer });
    render();
    const li = list.querySelector(`[data-id="${cid}"]`); // the list scrolls, not the page
    if (li && (li.offsetTop < list.scrollTop || li.offsetTop + li.offsetHeight > list.scrollTop + list.clientHeight)) list.scrollTop = li.offsetTop - 12;
  }
  function render() {
    const all = S.data.comments;
    const open = all.filter((c) => !c.done);
    $("[data-count]").textContent = String(open.length);
    list.replaceChildren();
    const mine = shown().slice().reverse();
    for (const c of mine) {
      const li = document.createElement("li");
      li.className = "rv-item" + (c.done ? " done" : "") + (S.focus === c.id ? " on" : "");
      li.dataset.id = c.id;
      li.tabIndex = 0;
      const head = document.createElement("div");
      head.className = "rv-item-head";
      const n = document.createElement("span");
      n.className = "rv-n";
      n.textContent = c.n;
      const who = document.createElement("b");
      who.textContent = c.name;
      const when = document.createElement("time");
      when.dateTime = new Date(c.at).toISOString();
      when.textContent = ago(c.at);
      head.append(n, who, when);
      if (c.done) { const d = document.createElement("span"); d.className = "rv-tag"; d.textContent = "Done"; head.append(d); }
      const p = document.createElement("p");
      p.textContent = c.text;
      li.append(head, p);
      if (c.label) { const on = document.createElement("small"); on.textContent = `On “${c.label}”`; li.append(on); }
      if (c.version < S.data.version) { const old = document.createElement("small"); old.className = "rv-old"; old.textContent = `On version ${c.version}`; li.append(old); }
      li.addEventListener("click", () => focusComment(c.id));
      li.addEventListener("keydown", (e) => { if (e.key === "Enter") focusComment(c.id); });
      list.append(li);
    }
    $("[data-empty]").hidden = mine.length > 0;
    $("[data-empty] b").textContent = all.length ? "No open comments here" : "No comments yet";
    sendPins();
  }
  $("[data-show-done]").addEventListener("change", (e) => { S.showDone = e.target.checked; render(); });

  // ── pages ──
  function openPage(n) {
    S.page = n;
    S.ready = false;
    pinsEl.replaceChildren();
    pagesEl.value = String(n);
    frame.src = `/r/${id}/${n}`;
  }
  pagesEl.addEventListener("change", () => { openPage(Number(pagesEl.value)); render(); });

  async function load(first) {
    try {
      const r = await fetch(`/api/review/${id}`, { cache: "no-store" });
      if (!r.ok) throw new Error();
      const d = await r.json();
      const changed = !S.data || d.version !== S.data.version;
      S.data = d;
      $("[data-meta]").textContent = `Version ${d.version} · updated ${ago(d.updated)}`;
      if (first) {
        pagesEl.replaceChildren(...d.pages.map((name, i) => Object.assign(document.createElement("option"), { value: String(i), textContent: name })));
        pagesEl.hidden = d.pages.length < 2;
        openPage(0);
      } else if (changed) openPage(S.page); // a new version was shared: show it
      render();
    } catch {
      if (first) $("[data-meta]").textContent = "This review couldn't be loaded. Reload the page to try again.";
    }
  }
  setWidth(innerWidth < 700 ? 390 : innerWidth < 1100 ? 810 : 1440);
  load(true);
  setInterval(() => { if (!document.hidden && !S.pick) load(false); }, 20000);
})();
