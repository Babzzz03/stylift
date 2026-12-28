// The docs (pages/docs/*.html): the sidebar shows which page you're on, a phone folds it into one button, the page
// lists its own sections ("On this page", from its h2s) and ends with the pages before and after it in the sidebar.
// Everything here only adds to what the page already shows, so the docs read the same without it.
(() => {
  const nav = document.getElementById("docs-nav");
  if (!nav) return;
  const here = location.pathname.replace(/\/+$/, "") || "/";
  const links = [...nav.querySelectorAll(".docs-links a[href]")];
  const at = links.findIndex((a) => a.getAttribute("href") === here);
  if (at >= 0) links[at].setAttribute("aria-current", "page");

  // on a phone the sidebar is one button that says where you are
  const toggle = nav.querySelector(".docs-toggle");
  if (toggle) {
    nav.classList.add("ready"); // (folded only once this can open it again)
    if (at >= 0) toggle.querySelector("span").textContent = links[at].textContent.trim();
    toggle.addEventListener("click", () => {
      const open = nav.classList.toggle("open");
      toggle.setAttribute("aria-expanded", String(open));
    });
  }

  // the pages before and after this one
  const pager = document.querySelector(".docs-pager");
  if (pager && at >= 0) {
    const card = (a, cls, label) => {
      const el = document.createElement("a");
      el.className = cls;
      el.href = a.getAttribute("href");
      const s = document.createElement("small");
      s.textContent = label;
      const b = document.createElement("b");
      b.textContent = a.textContent.trim();
      el.append(s, b);
      return el;
    };
    if (links[at - 1]) pager.append(card(links[at - 1], "prev", "Previous"));
    if (links[at + 1]) pager.append(card(links[at + 1], "next", "Next"));
  }

  // On this page: its sections, the one you're reading marked
  const toc = document.querySelector(".docs-toc");
  const heads = [...document.querySelectorAll(".docs-prose h2")];
  if (!toc) return;
  if (heads.length < 2) return toc.remove();
  const slug = (t) => t.toLowerCase().replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "-").slice(0, 60);
  const title = document.createElement("b");
  title.textContent = "On this page";
  toc.append(title);
  const items = heads.map((h) => {
    if (!h.id) h.id = slug(h.textContent);
    const a = document.createElement("a");
    a.href = "#" + h.id;
    a.textContent = h.textContent;
    toc.append(a);
    return a;
  });
  const mark = () => {
    let on = 0;
    heads.forEach((h, i) => { if (h.getBoundingClientRect().top < 140) on = i; });
    items.forEach((a, i) => a.classList.toggle("on", i === on));
  };
  addEventListener("scroll", mark, { passive: true });
  mark();
})();
