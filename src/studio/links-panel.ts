// The Links tool: every link on the open page, grouped by where it goes, each one editable, and the links that still
// go back to the original site changed in one go (to paths on your own site, to your domain, or to #). Opened from the
// Export menu and from the Link section of the Design tab. What it writes is what every export writes (shared/links.ts).
import { icon, type IconName } from "../shared/icons";
import { originOf, readLinks, type LinkGroup, type LinkInfo, type Retarget } from "../shared/links";

export interface LinksHost {
  doc(): Document | null;
  /** the open page's own address */
  pageUrl(): string;
  /** the address the project was captured from */
  original(): string;
  /** a whole-site project's page addresses, in order ([] for one page) */
  pages(): string[];
  /** set one link (by layer id): one undo step */
  setHref(id: string, href: string): void;
  /** change every link of a kind (see Retarget), on this page or on every page */
  retargetAll(to: Retarget, everyPage: boolean): Promise<{ links: number; pages: number }>;
  /** select the link on the canvas */
  show(id: string): void;
  toast(msg: string, error?: boolean): void;
}

const ORDER: LinkGroup[] = ["original", "own", "pages", "other", "page", "empty"];
const KIND_ICON: Record<LinkInfo["kind"], IconName> = { button: "button", image: "image", link: "link" };
const hostOf = (u: string) => {
  try {
    return new URL(u).host.replace(/^www\./, "");
  } catch {
    return "the original site";
  }
};
const shortUrl = (abs: string) => abs.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");

export function createLinksPanel(host: LinksHost) {
  const dlg = document.createElement("dialog");
  dlg.className = "links-dialog";
  dlg.tabIndex = -1; // it takes the focus when it opens, not its close button
  dlg.setAttribute("aria-labelledby", "links-title");
  document.body.appendChild(dlg);
  dlg.addEventListener("click", (e) => {
    if (e.target === dlg) dlg.close(); // a click on the backdrop
  });
  let everyPage = true;
  let domain = "";

  const links = () => {
    const d = host.doc();
    return d ? readLinks(d, host.pageUrl(), host.original(), host.pages()) : [];
  };

  function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  }
  function btn(label: string, cls: string, run: () => void, ic?: IconName): HTMLButtonElement {
    const b = el("button", cls);
    b.type = "button";
    if (ic) b.innerHTML = icon(ic, 14);
    b.append(document.createTextNode(label));
    b.addEventListener("click", run);
    return b;
  }

  async function bulk(to: Retarget, what: string): Promise<void> {
    const r = await host.retargetAll(to, everyPage && host.pages().length > 1);
    host.toast(r.links ? `${r.links} link${r.links === 1 ? "" : "s"} now ${what}${r.pages > 1 ? `, on ${r.pages} pages` : ""}. Undo puts them back.` : "No links needed changing.");
    render();
  }

  function row(l: LinkInfo): HTMLElement {
    const r = el("div", "lk-row");
    const ic = el("span", "lk-ic");
    ic.innerHTML = icon(KIND_ICON[l.kind], 14);
    const main = el("div", "lk-main");
    const label = el("div", "lk-label", l.label);
    label.title = l.label;
    const input = el("input", "lk-url");
    input.value = l.href;
    input.placeholder = "No address";
    input.spellcheck = false;
    input.setAttribute("aria-label", `Address for ${l.label}`);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") input.blur();
      if (e.key === "Escape") {
        e.preventDefault();
        input.value = l.href;
        input.blur();
      }
    });
    input.addEventListener("change", () => {
      if (!l.id || input.value.trim() === l.href.trim()) return;
      host.setHref(l.id, input.value.trim());
      render();
    });
    main.append(label, input);
    // where a link that doesn't say a full address actually goes
    if (l.abs && l.group === "original" && l.href.trim() !== l.abs) main.append(el("div", "lk-to", `Opens ${shortUrl(l.abs)}`));
    r.append(ic, main);
    if (l.id) {
      const show = btn("", "lk-show", () => {
        dlg.close();
        host.show(l.id!);
      }, "eye");
      show.setAttribute("aria-label", `Show ${l.label} on the canvas`);
      show.dataset.tip = "Show it on the canvas";
      r.append(show);
    }
    return r;
  }

  function render(): void {
    const all = links();
    const orig = hostOf(host.original());
    const many = host.pages().length > 1;
    const by = new Map<LinkGroup, LinkInfo[]>();
    for (const l of all) by.set(l.group, [...(by.get(l.group) || []), l]);
    const scroll = dlg.querySelector(".links-body")?.scrollTop || 0;

    const head = el("header", "links-head");
    const titles = el("div");
    const h = el("h2", "", "Links");
    h.id = "links-title";
    titles.append(h, el("p", "", `${all.length} link${all.length === 1 ? "" : "s"} on this page. Every export writes each one exactly as it reads here.`));
    const close = btn("", "links-close", () => dlg.close(), "close");
    close.setAttribute("aria-label", "Close");
    head.append(titles, close);

    const back = by.get("original") || [];
    const fix = el("div", back.length ? "links-fix" : "links-fix ok");
    if (back.length) {
      const t = el("div", "lf-title");
      t.innerHTML = icon("globe", 15);
      t.append(document.createTextNode(`${back.length} link${back.length === 1 ? "" : "s"} still go${back.length === 1 ? "es" : ""} back to ${orig}`));
      const actions = el("div", "lf-actions");
      // an example of what they'd become: a real path rather than the home page's "/"
      const sample = (back.find((l) => l.abs && new URL(l.abs).pathname.length > 1) || back.find((l) => l.abs))?.abs;
      const asPath = btn("Make them paths on your site", "lf-btn primary", () => void bulk({ to: "path" }, "paths on your site"), "link");
      if (sample) asPath.append(el("small", "", new URL(sample).pathname));
      const hash = btn("Set them to #", "lf-btn", () => void bulk({ to: "hash" }, "set to #"));
      actions.append(asPath, hash);
      const dom = el("form", "lf-domain");
      const di = el("input");
      di.placeholder = "yoursite.com";
      di.value = domain;
      di.spellcheck = false;
      di.setAttribute("aria-label", "Your domain");
      di.addEventListener("input", () => (domain = di.value));
      const go = el("button", "lf-btn", "Use my domain");
      go.type = "submit";
      dom.append(di, go);
      dom.addEventListener("submit", (e) => {
        e.preventDefault();
        const origin = originOf(di.value);
        if (!origin) return host.toast("Type a domain like yoursite.com.", true);
        void bulk({ to: "domain", origin }, `on ${origin.replace(/^https:\/\//, "")}`);
      });
      fix.append(t, actions, dom);
      if (many) {
        const lab = el("label", "lf-every");
        const cb = el("input");
        cb.type = "checkbox";
        cb.checked = everyPage;
        cb.addEventListener("change", () => (everyPage = cb.checked));
        lab.append(cb, document.createTextNode(`On all ${host.pages().length} pages`));
        fix.append(lab);
      }
    } else {
      fix.innerHTML = icon("check", 15);
      fix.append(document.createTextNode(`No link on this page goes back to ${orig}.`));
    }

    const body = el("div", "links-body");
    const TITLES: Record<LinkGroup, [string, string]> = {
      original: [`Back to ${orig}`, "These open the original site."],
      own: ["Paths on your site", "They open pages on the site you host the export on."],
      pages: ["Pages in this project", "The whole-site exports link these to their own pages."],
      other: ["Other sites", "Social profiles, tools and anything else outside the site."],
      page: ["On this page, email and phone", "Jumps to a section, or opens email or a call."],
      empty: ["No address yet", "Buttons and links that don't go anywhere."],
    };
    for (const g of ORDER) {
      const list = by.get(g);
      if (!list?.length) continue;
      const sec = el("section", "lk-group");
      const gh = el("div", "lk-ghead");
      const name = el("h3", "", TITLES[g][0]);
      name.append(el("span", "lk-count", String(list.length)));
      gh.append(name);
      if (g === "own") gh.append(btn(`Point them at ${orig}`, "lk-gbtn", () => void bulk({ to: "original" }, `full addresses on ${orig}`)));
      sec.append(gh, el("p", "lk-ghint", TITLES[g][1]), ...list.map(row));
      body.append(sec);
    }
    if (!all.length) body.append(el("p", "lk-empty", "This page has no links."));
    dlg.replaceChildren(head, fix, body);
    body.scrollTop = scroll;
  }

  return {
    open(): void {
      render();
      if (!dlg.open) {
        dlg.showModal();
        dlg.focus();
      }
    },
    /** links on the open page that still go back to the original site */
    backCount: (): number => links().filter((l) => l.group === "original").length,
    refresh(): void {
      if (dlg.open) render();
    },
  };
}
