// StyleLift — the hero's live demo: a sample page (Lumi, a made-up brand) open in a small StyleLift Studio, at desktop,
// tablet and phone size side by side. Visitors pan and zoom the canvas, hover and click layers, double click text to
// type (every size follows), change a colour, peek at the code and replay the page's entrances. Two named cursors show
// it off until the visitor touches it. Same origin frames: the sample page runs no script of its own, this drives it.
(() => {
  const root = document.querySelector(".sd");
  if (!root) return;
  const canvas = root.querySelector(".sd-canvas");
  const insp = root.querySelector(".sd-insp");
  const zoomLabel = root.querySelector('[data-act="fit"]');
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const src = root.dataset.src;
  const BOARDS = [
    { id: "desktop", label: "Desktop", w: 1440 },
    { id: "tablet", label: "Tablet", w: 810 },
    { id: "phone", label: "Phone", w: 390 },
  ];
  const GAP = 150, PAD = 36, TOP = 92;
  const BLUE = "#4f6ae6";
  const mk = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  // ---- the boards: one frame per size, all the same page --------------------------------------------------------
  const world = mk("div", "sd-world");
  const over = mk("div", "sd-over");
  canvas.append(world, over);
  let x = 0;
  for (const b of BOARDS) {
    b.x = x; b.h = 2600; x += b.w + GAP;
    b.el = mk("div", "sd-board");
    b.frame = mk("iframe");
    b.frame.title = `Lumi sample page, ${b.label.toLowerCase()} size`;
    b.frame.tabIndex = -1;
    b.frame.setAttribute("scrolling", "no");
    b.frame.loading = "eager";
    b.el.style.cssText = `left:${b.x}px;width:${b.w}px`;
    b.frame.style.width = b.w + "px";
    b.frame.style.height = b.el.style.height = b.h + "px";
    b.el.appendChild(b.frame);
    world.appendChild(b.el);
    b.tag = mk("div", "sd-label", `<b>${b.label}</b><span>${b.w}</span>`);
    over.appendChild(b.tag);
  }
  const WORLD_W = x - GAP;
  const board = (id) => BOARDS.find((b) => b.id === id);

  // ---- the view: pan and zoom -------------------------------------------------------------------------------------
  const view = { x: PAD, y: TOP, z: 0.3 };
  const narrow = () => canvas.clientWidth < 640;
  const fitView = () => {
    const W = canvas.clientWidth;
    if (narrow()) { const p = board("phone"); const z = clamp((W - 2 * PAD) / p.w, 0.2, 0.9); return { z, x: (W - p.w * z) / 2 - p.x * z, y: TOP }; }
    const z = clamp((W - 2 * PAD) / WORLD_W, 0.12, 1);
    return { z, x: (W - WORLD_W * z) / 2, y: TOP };
  };
  let anim = 0;
  const animateTo = (to, ms = 520) => {
    cancelAnimationFrame(anim);
    const from = { ...view }, t0 = performance.now();
    const step = (t) => {
      const p = calm ? 1 : Math.min(1, (t - t0) / ms), e = 1 - Math.pow(1 - p, 3);
      view.x = from.x + (to.x - from.x) * e; view.y = from.y + (to.y - from.y) * e; view.z = from.z + (to.z - from.z) * e;
      paint();
      if (p < 1) anim = requestAnimationFrame(step);
    };
    anim = requestAnimationFrame(step);
  };
  const zoomAt = (z1, sx, sy) => {
    z1 = clamp(z1, 0.08, 2);
    const wx = (sx - view.x) / view.z, wy = (sy - view.y) / view.z;
    view.z = z1; view.x = sx - wx * z1; view.y = sy - wy * z1;
    paint();
  };
  const toScreen = (wx, wy) => [view.x + wx * view.z, view.y + wy * view.z];
  const local = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };

  // ---- layers: what a point is over, what it's called, where it is -------------------------------------------------
  const ownText = (e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
  const layerOf = (e) => {
    if (!e || !e.ownerDocument) return null;
    const body = e.ownerDocument.body;
    const svg = e.closest && e.closest("svg");
    if (svg) e = svg;
    while (e && e !== body && /^(EM|B|STRONG|I|SUP|SUB|SMALL)$/.test(e.tagName) && e.parentElement && e.parentElement !== body && !e.dataset.layer) e = e.parentElement;
    while (e && e !== body && !(e.dataset?.layer || ownText(e) || e.tagName.toLowerCase() === "svg" || e.classList?.length)) e = e.parentElement;
    return e && e !== body && e !== e.ownerDocument.documentElement ? e : null;
  };
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const nameOf = (e) => {
    if (e.dataset.layer) return e.dataset.layer;
    const t = e.tagName.toLowerCase();
    if (/^h[1-6]$/.test(t)) return "Heading";
    if (t === "p") return "Text";
    if (t === "a") return e.classList.contains("btn") ? "Button" : "Link";
    if (t === "svg") return "Vector";
    if (t === "img") return "Image";
    if (ownText(e)) return "Text";
    return e.classList.length ? cap(e.classList[0]) : "Frame";
  };
  const isText = (e) => !!e && (ownText(e) || /^(H[1-6]|P)$/.test(e.tagName)) && e.tagName.toLowerCase() !== "svg";
  const nodeIn = (b, sd) => b.doc && b.doc.querySelector(`[data-sd="${sd}"]`);
  const rectOf = (b, sd) => {
    const e = nodeIn(b, sd);
    if (!e) return null;
    const r = e.getBoundingClientRect();
    return { x: b.x + r.left, y: r.top, w: r.width, h: r.height };
  };
  const hit = (sx, sy) => {
    const wx = (sx - view.x) / view.z, wy = (sy - view.y) / view.z;
    const b = BOARDS.find((k) => wx >= k.x && wx <= k.x + k.w && wy >= 0 && wy <= k.h);
    if (!b || !b.doc) return null;
    const e = layerOf(b.doc.elementFromPoint(wx - b.x, wy));
    return e ? { b, sd: e.dataset.sd, el: e } : null;
  };

  // ---- the overlay: labels, hover, selections, cursors --------------------------------------------------------------
  const box = (cls) => { const e = mk("div", "sd-box " + (cls || "")); over.appendChild(e); return e; };
  const hoverBox = box("hover");
  const selBox = box("sel");
  selBox.innerHTML = '<i class="h tl"></i><i class="h tr"></i><i class="h bl"></i><i class="h br"></i><span class="nm"></span><span class="sz"></span>';
  const linked = BOARDS.map(() => box("linked"));
  let hover = null, sel = null, editing = null, others = [];
  const place = (el, r, show = true) => {
    if (!r || !show) { el.style.display = "none"; return; }
    const [sx, sy] = toScreen(r.x, r.y);
    el.style.display = "block";
    el.style.transform = `translate(${sx}px, ${sy}px)`;
    el.style.width = Math.max(2, r.w * view.z) + "px";
    el.style.height = Math.max(2, r.h * view.z) + "px";
  };
  let dirty = false;
  const paint = () => { if (!dirty) { dirty = true; requestAnimationFrame(draw); } };
  function draw() {
    dirty = false;
    world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.z})`;
    for (const b of BOARDS) {
      const [sx, sy] = toScreen(b.x, 0);
      b.tag.style.transform = `translate(${sx}px, ${sy - 24}px)`;
      b.tag.style.maxWidth = b.w * view.z + "px";
      b.tag.classList.toggle("on", !!sel && sel.b === b);
    }
    place(hoverBox, hover && !(sel && hover.b === sel.b && hover.sd === sel.sd) ? rectOf(hover.b, hover.sd) : null);
    const sr = sel && rectOf(sel.b, sel.sd);
    place(selBox, sr);
    if (sr) {
      selBox.querySelector(".nm").textContent = editing ? "Editing text" : nameOf(nodeIn(sel.b, sel.sd));
      selBox.querySelector(".sz").textContent = `${Math.round(sr.w)} × ${Math.round(sr.h)}`;
    }
    BOARDS.forEach((b, i) => place(linked[i], sel && b !== sel.b ? rectOf(b, sel.sd) : null));
    for (const o of others) {
      place(o.box, o.sd != null ? rectOf(o.b, o.sd) : null);
      const [cx, cy] = toScreen(o.wx, o.wy);
      o.cur.style.transform = `translate(${cx}px, ${cy}px)`;
    }
    if (zoomLabel) zoomLabel.textContent = Math.round(view.z * 100) + "%";
  }

  // ---- edits: text and colour, reaching every size ------------------------------------------------------------------
  const originals = new Map(); // "sd" → { html, style } as the page shipped
  const keep = (sd) => { if (!originals.has(sd)) { const e = nodeIn(BOARDS[0], sd); originals.set(sd, { html: e.innerHTML, style: e.getAttribute("style") || "" }); } };
  const everywhere = (sd, fn) => { for (const b of BOARDS) { const e = nodeIn(b, sd); if (e) fn(e, b); } };
  const setHtml = (sd, html, except) => { keep(sd); everywhere(sd, (e) => { if (e !== except) e.innerHTML = html; }); paint(); };
  const setColor = (sd, color) => {
    keep(sd);
    const text = isText(nodeIn(BOARDS[0], sd));
    everywhere(sd, (e) => { if (text) e.style.color = color; else e.style.background = color; });
    paint();
    renderInsp();
  };
  const restore = (sd) => { const o = originals.get(sd); if (!o) return; everywhere(sd, (e) => { e.innerHTML = o.html; if (o.style) e.setAttribute("style", o.style); else e.removeAttribute("style"); }); originals.delete(sd); };

  const startEdit = (t) => {
    if (!t || !isText(t.el)) return;
    stopEdit();
    select(t);
    keep(t.sd);
    editing = t;
    const e = t.el;
    e.setAttribute("contenteditable", "true");
    e.focus({ preventScroll: true });
    const s = t.b.doc.getSelection();
    s.selectAllChildren(e);
    e.addEventListener("input", onType);
    e.addEventListener("keydown", onEditKey);
    root.classList.add("editing");
    paint();
  };
  function onType() { if (editing) setHtml(editing.sd, editing.el.innerHTML, editing.el); }
  function onEditKey(e) { if (e.key === "Escape" || (e.key === "Enter" && !e.shiftKey)) { e.preventDefault(); stopEdit(); canvas.focus({ preventScroll: true }); } }
  function stopEdit() {
    if (!editing) return;
    const e = editing.el;
    e.removeAttribute("contenteditable");
    e.removeEventListener("input", onType);
    e.removeEventListener("keydown", onEditKey);
    editing.b.doc.getSelection().removeAllRanges();
    editing = null;
    root.classList.remove("editing");
    paint();
  }

  // ---- the inspector -----------------------------------------------------------------------------------------------
  const SWATCHES = ["#0f2e24", "#3f8f45", "#ff7a59", "#4f6ae6", "#d7f36b", "#fffdf7"];
  const hex = (c) => {
    const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/.exec(c || "");
    if (!m || m[4] === "0") return null;
    return "#" + [m[1], m[2], m[3]].map((v) => Number(v).toString(16).padStart(2, "0")).join("").toUpperCase();
  };
  let tab = "design";
  const codeOf = (e) => {
    let h = e.outerHTML
      .replace(/\sdata-(sd|layer)="[^"]*"/g, "").replace(/\scontenteditable="[^"]*"/g, "")
      .replace(/\sd="([^"]{28})[^"]*"/g, ' d="$1…"')
      .replace(/\sclass=/g, " className=")
      .replace(/\sstyle="([^"]*)"/g, (_m, css) => " style={{ " + css.split(";").map((d) => d.trim()).filter(Boolean).map((d) => { const [k, ...v] = d.split(":"); return `${k.trim().replace(/-([a-z])/g, (_x, c) => c.toUpperCase())}: "${v.join(":").trim()}"`; }).join(", ") + " }}");
    const lines = h.split("\n");
    const ind = Math.min(...lines.slice(1).filter((l) => l.trim()).map((l) => l.match(/^ */)[0].length), 99);
    h = [lines[0], ...lines.slice(1).map((l) => l.slice(ind === 99 ? 0 : ind))].join("\n");
    const out = h.split("\n");
    return out.length > 18 ? out.slice(0, 18).join("\n") + "\n  …" : h;
  };
  const hl = (code) => esc(code).replace(/(&lt;\/?)([\w.-]+)|([\w:-]+)=(\{\{[^}]*\}\}|"[^"]*")/g, (_m, lt, tag, name, val) =>
    lt !== undefined ? `${lt}<span class="t">${tag}</span>` : `<span class="a">${name}</span>=<span class="s">${val}</span>`);
  function renderInsp() {
    if (!insp) return;
    if (!sel) { insp.hidden = true; return; }
    const e = nodeIn(sel.b, sel.sd);
    if (!e) { insp.hidden = true; return; }
    const cs = sel.b.doc.defaultView.getComputedStyle(e);
    const r = e.getBoundingClientRect();
    const text = isText(e);
    const fg = hex(cs.color), bg = hex(cs.backgroundColor) || (cs.backgroundImage !== "none" ? "Gradient" : null);
    const anim = cs.animationName && cs.animationName !== "none" ? `${cs.animationName.split(",")[0]} · ${parseFloat(cs.animationDuration)} s` : null;
    const fam = cs.fontFamily.split(",")[0].replace(/["']/g, "");
    const chosen = (text ? e.style.color : e.style.background) || "";
    insp.innerHTML = `
      <header><b>${esc(nameOf(e))}</b><code>&lt;${e.tagName.toLowerCase()}&gt;</code></header>
      <div class="sd-tabs" role="tablist"><button type="button" data-t="design" aria-selected="${tab === "design"}">Design</button><button type="button" data-t="code" aria-selected="${tab === "code"}">Code</button></div>
      ${tab === "design" ? `
      <dl>
        <div><dt>Size on ${sel.b.label}</dt><dd>${Math.round(r.width)} × ${Math.round(r.height)}</dd></div>
        ${text ? `<div><dt>Font</dt><dd>${esc(fam)}</dd></div><div><dt>Type</dt><dd>${Math.round(parseFloat(cs.fontSize))} px · ${cs.fontWeight}</dd></div>` : ""}
        ${text && fg ? `<div><dt>Text</dt><dd><i class="sw" style="background:${fg}"></i>${fg}</dd></div>` : ""}
        ${bg ? `<div><dt>Fill</dt><dd><i class="sw" style="background:${bg === "Gradient" ? cs.backgroundImage : bg}"></i>${bg}</dd></div>` : ""}
        ${anim ? `<div><dt>Entrance</dt><dd>${esc(anim)}</dd></div>` : ""}
      </dl>
      <p class="sd-k">${text ? "Text color" : "Fill"}</p>
      <div class="sd-sws">${SWATCHES.map((c) => `<button type="button" data-c="${c}" style="background:${c}" aria-label="Use ${c}" aria-pressed="${chosen && hex(chosen) === c}"></button>`).join("")}</div>
      <p class="sd-tip">${text ? "Double click the text on the canvas to type. " : ""}Changes reach all three sizes.</p>`
      : `<pre class="sd-code">${hl(codeOf(e))}</pre><p class="sd-tip">What the React export holds for this layer.</p>`}`;
    insp.hidden = false;
  }
  insp?.addEventListener("click", (ev) => {
    const t = ev.target.closest("[data-t]");
    if (t) { tab = t.dataset.t; renderInsp(); return; }
    const c = ev.target.closest("[data-c]");
    if (c && sel) { stopAuto(); setColor(sel.sd, c.dataset.c); }
  });

  // ---- selection -----------------------------------------------------------------------------------------------------
  function select(t) {
    sel = t ? { b: t.b, sd: t.sd } : null;
    renderInsp();
    paint();
    if (sel) requestAnimationFrame(reveal);
  }
  // keep the selection in sight: above the inspector when it sits over the canvas (phones), below the toolbars
  function reveal() {
    const r = sel && rectOf(sel.b, sel.sd);
    if (!r) return;
    const H = canvas.clientHeight;
    const sheet = insp && !insp.hidden && insp.getBoundingClientRect().width > canvas.clientWidth * .7 ? insp.offsetHeight + 16 : 0;
    const top = 64, bottom = H - sheet - 16;
    const [, sy] = toScreen(r.x, r.y), sh = r.h * view.z;
    if (sy >= top && sy + sh <= bottom) return;
    const want = sh > bottom - top ? top : top + (bottom - top - sh) / 2;
    animateTo({ ...view, y: view.y + (want - sy) }, 380);
  }

  // ---- input: mouse, trackpad, touch, keys -----------------------------------------------------------------------
  let active = false; // plain scrolling pans the canvas only once the visitor has clicked into it
  const pointers = new Map();
  let down = null, pinch = null;
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const first = hit(...local(e)); // what was under the pointer before the collaborators' edits are put back
    stopAuto();
    active = true;
    root.classList.add("live");
    pointers.set(e.pointerId, local(e));
    if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), z: view.z }; down = null; return; }
    const [sx, sy] = local(e);
    down = { sx, sy, vx: view.x, vy: view.y, moved: false, id: e.pointerId, t: first };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    const p = local(e);
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, p);
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      zoomAt(pinch.z * Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch.d, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
      return;
    }
    if (down && down.id === e.pointerId) {
      const dx = p[0] - down.sx, dy = p[1] - down.sy;
      if (!down.moved && Math.hypot(dx, dy) > 4) { down.moved = true; root.classList.add("panning"); }
      if (down.moved) { view.x = down.vx + dx; view.y = down.vy + dy; hover = null; paint(); }
      return;
    }
    if (e.pointerType === "mouse") { const t = hit(p[0], p[1]); if ((t && t.sd) !== (hover && hover.sd) || (t && t.b) !== (hover && hover.b)) { hover = t; paint(); } }
  });
  const lift = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (!down || down.id !== e.pointerId) return;
    const d = down; down = null;
    root.classList.remove("panning");
    if (d.moved || e.type === "pointercancel") return;
    const t = d.t && nodeIn(d.t.b, d.t.sd) ? { ...d.t, el: nodeIn(d.t.b, d.t.sd) } : null;
    if (editing && t && t.b === editing.b && t.sd === editing.sd) return; // clicks inside the text being typed
    stopEdit();
    select(t);
  };
  canvas.addEventListener("pointerup", lift);
  canvas.addEventListener("pointercancel", lift);
  canvas.addEventListener("pointerleave", () => { if (hover) { hover = null; paint(); } });
  canvas.addEventListener("dblclick", (e) => { const [sx, sy] = local(e); const t = hit(sx, sy); if (t && isText(t.el)) startEdit(t); });
  canvas.addEventListener("wheel", (e) => {
    const pinchy = e.ctrlKey || e.metaKey;
    if (!pinchy && !active && !root.classList.contains("full")) return; // let the page scroll by
    e.preventDefault();
    stopAuto();
    const [sx, sy] = local(e);
    if (pinchy) zoomAt(view.z * Math.exp(-e.deltaY * 0.01), sx, sy);
    else { view.x -= e.deltaX; view.y -= e.deltaY; paint(); }
  }, { passive: false });
  document.addEventListener("pointerdown", (e) => { if (!root.contains(e.target)) { active = false; root.classList.remove("live"); } });
  canvas.addEventListener("keydown", (e) => {
    if (editing) return;
    const c = [canvas.clientWidth / 2, canvas.clientHeight / 2];
    if (e.key === "Escape") { if (root.classList.contains("full")) toggleFull(false); else select(null); }
    else if (e.key === "+" || e.key === "=") zoomAt(view.z * 1.25, ...c);
    else if (e.key === "-") zoomAt(view.z / 1.25, ...c);
    else if (e.key === "0") animateTo(fitView());
    else return;
    e.preventDefault();
  });

  // ---- toolbar -------------------------------------------------------------------------------------------------------
  const replay = () => { for (const b of BOARDS) { if (!b.doc) continue; const h = b.doc.documentElement; h.classList.remove("go"); void h.offsetWidth; h.classList.add("go"); } setTimeout(paint, 60); };
  function toggleFull(on) {
    root.classList.toggle("full", on);
    document.documentElement.classList.toggle("sd-lock", on);
    const fb = root.querySelector('[data-act="full"]');
    if (fb) fb.setAttribute("aria-pressed", String(on));
    requestAnimationFrame(() => animateTo(fitView(), 1));
  }
  root.addEventListener("click", (e) => {
    const b = e.target.closest("[data-act], [data-board]");
    if (!b || !root.contains(b)) return;
    stopAuto();
    const c = [canvas.clientWidth / 2, canvas.clientHeight / 2];
    if (b.dataset.board) {
      const k = board(b.dataset.board), W = canvas.clientWidth;
      const z = clamp((W - 2 * PAD) / k.w, 0.1, 1);
      animateTo({ z, x: (W - k.w * z) / 2 - k.x * z, y: TOP });
      for (const o of root.querySelectorAll("[data-board]")) o.setAttribute("aria-pressed", String(o === b));
      return;
    }
    const a = b.dataset.act;
    if (a === "in") zoomAt(view.z * 1.25, ...c);
    else if (a === "out") zoomAt(view.z / 1.25, ...c);
    else if (a === "fit") { animateTo(fitView()); for (const o of root.querySelectorAll("[data-board]")) o.setAttribute("aria-pressed", "false"); }
    else if (a === "replay") replay();
    else if (a === "full") toggleFull(!root.classList.contains("full"));
  });

  // ---- loading the boards ------------------------------------------------------------------------------------------
  let ready = 0;
  const prep = (b) => {
    const d = b.frame.contentDocument;
    if (!d || !d.body) return;
    b.doc = d;
    let i = 0;
    for (const e of d.body.querySelectorAll("*")) e.dataset.sd = String(i++);
    const st = d.createElement("style");
    st.textContent = `[contenteditable]{outline:none;caret-color:${BLUE}} ::selection{background:rgba(79,106,230,.22)} a{cursor:default}`;
    d.head.appendChild(st);
    const size = () => { const h = Math.ceil(d.documentElement.scrollHeight); if (h && h !== b.h) { b.h = h; b.frame.style.height = h + "px"; b.el.style.height = h + "px"; paint(); } };
    size();
    (d.fonts ? d.fonts.ready : Promise.resolve()).then(() => { size(); setTimeout(size, 600); });
    if (++ready === BOARDS.length) { root.classList.add("ready"); maybeAuto(); }
  };
  for (const b of BOARDS) { b.frame.addEventListener("load", () => prep(b)); b.frame.src = src; }
  Object.assign(view, fitView());
  paint();
  new ResizeObserver(() => { if (!down) { Object.assign(view, fitView()); paint(); } }).observe(canvas);

  // ---- autoplay: two collaborators show what it does ---------------------------------------------------------------
  const PEOPLE = [{ name: "Ada", color: "#7c5cff" }, { name: "Kai", color: "#f26b45" }];
  let auto = null; // { alive, timer }
  const cursorFor = (p) => {
    const cur = mk("div", "sd-cur", `<svg viewBox="0 0 24 24"><path d="M4.5 3.2 19 10.6l-6.4 1.7-3 6.2z" fill="${p.color}" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg><span style="background:${p.color}">${p.name}</span>`);
    const bx = box("other"); bx.style.setProperty("--c", p.color);
    over.append(cur);
    return { ...p, cur, box: bx, b: null, sd: null, wx: 0, wy: 0 };
  };
  const live = () => !!(auto && auto.alive); // the visitor can stop the show at any await
  const wait = (ms) => new Promise((r) => { if (!live()) return r(); auto.timer = setTimeout(r, ms); });
  const glide = (o, wx, wy, ms = 900) => new Promise((res) => {
    const fx = o.wx, fy = o.wy, t0 = performance.now();
    const step = (t) => {
      if (!live()) return res();
      const p = Math.min(1, (t - t0) / ms), e = p < .5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
      o.wx = fx + (wx - fx) * e; o.wy = fy + (wy - fy) * e; paint();
      if (p < 1) requestAnimationFrame(step); else res();
    };
    requestAnimationFrame(step);
  });
  const tap = (o) => { o.cur.classList.remove("tap"); void o.cur.offsetWidth; o.cur.classList.add("tap"); };
  const target = (bid, q) => { const b = board(bid), e = b.doc && b.doc.querySelector(q); return e ? { b, sd: e.dataset.sd, el: e } : null; };
  const goTo = async (o, t, fx = .42, fy = .55) => { const r = rectOf(t.b, t.sd); await glide(o, r.x + r.w * fx, r.y + r.h * fy); };
  const typeInto = async (o, t, parts) => {
    keep(t.sd);
    const full = [];
    for (const p of parts) for (const ch of p.t) {
      if (!live()) return;
      full.push({ ch, em: p.em });
      let html = "", em = false;
      for (const c of full) { if (c.em && !em) { html += "<em>"; em = true; } if (!c.em && em) { html += "</em>"; em = false; } html += esc(c.ch); }
      if (em) html += "</em>";
      setHtml(t.sd, html + '<span class="sd-caret" style="display:inline-block;width:3px;height:.9em;margin-left:2px;vertical-align:-.08em;background:' + o.color + '"></span>');
      await wait(55 + Math.random() * 45);
    }
    setHtml(t.sd, (() => { let h = "", em = false; for (const c of full) { if (c.em && !em) { h += "<em>"; em = true; } if (!c.em && em) { h += "</em>"; em = false; } h += esc(c.ch); } return em ? h + "</em>" : h; })());
  };
  async function run() {
    const [ada, kai] = others;
    const nar = narrow();
    const B = (id) => (nar ? "phone" : id);
    const start = (o, bid) => { const b = board(bid); o.wx = b.x + b.w * (o === ada ? .2 : .8); o.wy = 900; };
    start(ada, B("desktop")); start(kai, B("tablet"));
    for (const o of others) o.cur.classList.add("on");
    while (live()) {
      // Ada retitles the page on the desktop artboard; the other sizes follow
      const h1 = target(B("desktop"), "h1");
      await goTo(ada, h1, .3, .5); if (!live()) break;
      tap(ada); ada.b = h1.b; ada.sd = h1.sd; paint(); await wait(500);
      tap(ada); await wait(250);
      await typeInto(ada, h1, [{ t: "Money that " }, { t: "moves", em: true }, { t: " with you." }]); if (!live()) break;
      await wait(700);
      // Kai recolours the main button on the tablet artboard
      const btn = target(B("tablet"), ".hero .btn.dark");
      await goTo(kai, btn); if (!live()) break;
      tap(kai); kai.b = btn.b; kai.sd = btn.sd; paint(); await wait(700);
      keep(btn.sd); everywhere(btn.sd, (e) => { e.style.background = "#f26b45"; e.style.color = "#fff"; }); paint(); await wait(1200);
      // Ada picks the card on the phone; Kai a feature card on the desktop
      const card = target(B("phone"), ".hero .card");
      await goTo(ada, card, .5, .4); if (!live()) break;
      tap(ada); ada.b = card.b; ada.sd = card.sd; paint(); await wait(1300);
      const tile = target(B("desktop"), ".tile:nth-child(2)");
      if (tile) { await goTo(kai, tile, .55, .3); if (!live()) break; tap(kai); kai.b = tile.b; kai.sd = tile.sd; paint(); await wait(1600); }
      // put the page back and go again
      ada.sd = kai.sd = null; paint(); await wait(900);
      for (const sd of [...originals.keys()]) restore(sd);
      paint(); await wait(1600);
    }
  }
  function maybeAuto() {
    if (calm || auto || root.dataset.played) return;
    const io = new IntersectionObserver((es) => {
      if (!es.some((e) => e.isIntersecting) || auto || root.dataset.played) return;
      io.disconnect();
      if (root.closest("[hidden]")) return;
      auto = { alive: true, timer: 0 };
      others = PEOPLE.map(cursorFor);
      run();
    }, { threshold: .25 });
    io.observe(canvas);
  }
  // the visitor switched the hero to the film: the collaborators stop
  new MutationObserver(() => { if (root.hidden) stopAuto(); }).observe(root, { attributes: true, attributeFilter: ["hidden"] });
  function stopAuto() {
    root.dataset.played = "1";
    if (!auto) return;
    auto.alive = false;
    clearTimeout(auto.timer);
    for (const o of others) { o.cur.classList.remove("on"); o.box.remove(); setTimeout(() => o.cur.remove(), 400); }
    others = [];
    for (const sd of [...originals.keys()]) restore(sd);
    auto = null;
    paint();
  }
})();
