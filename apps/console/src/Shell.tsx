import { useEffect, useState, type ReactNode } from "react";

type Dot = "lime" | "orange" | "blue" | "violet" | "green" | "pink" | "sand" | "grey";
type IconName = "home" | "play" | "wallet" | "eye" | "list" | "receipt" | "book" | "doc" | "code" | "link" | "more";

interface Item { href: string; label: string; dot: Dot; icon: IconName; hint?: string; external?: boolean }
interface Group { title: string; items: Item[] }

/** Every destination in the app, grouped the way a first-time visitor needs them. */
const GROUPS: Group[] = [
  {
    title: "Operate",
    items: [
      { href: "/", label: "Home", dot: "lime", icon: "home", hint: "What Writ is, in one screen" },
      { href: "/demo", label: "Demo", dot: "orange", icon: "play", hint: "Pay, then try to steal it back — no wallet needed" },
      { href: "/console", label: "Console", dot: "blue", icon: "wallet", hint: "Sign orders with your own QoreX wallet" },
      { href: "/watch", label: "Watch", dot: "violet", icon: "eye", hint: "Every message, scored before the model sees it" },
    ],
  },
  {
    title: "Trust",
    items: [
      { href: "/#how", label: "How it works", dot: "green", icon: "list", hint: "The four checks an order has to pass" },
      { href: "/#receipts", label: "Proof & receipts", dot: "pink", icon: "receipt", hint: "What the chain recorded, not what the agent says" },
      { href: "/#record", label: "The record", dot: "sand", icon: "book", hint: "The incidents Writ exists to prevent" },
      { href: "/#faq", label: "FAQ", dot: "grey", icon: "doc", hint: "The questions a reviewer asks first" },
      { href: "/qday", label: "Q-day drill", dot: "pink", icon: "play", hint: "The day the classical key stops working — flip the switch" },
    ],
  },
  {
    title: "Ecosystem",
    items: [
      { href: "https://github.com/kaelah971/writ/tree/main/docs", label: "Docs", dot: "grey", icon: "doc", external: true },
      { href: "https://github.com/kaelah971/writ", label: "Source", dot: "grey", icon: "code", external: true },
      { href: "https://qorechain.io", label: "QoreChain", dot: "lime", icon: "link", external: true },
    ],
  },
];

const TABS: Item[] = [
  { href: "/", label: "Home", dot: "lime", icon: "home" },
  { href: "/demo", label: "Demo", dot: "orange", icon: "play" },
  { href: "/console", label: "Console", dot: "blue", icon: "wallet" },
  { href: "/watch", label: "Watch", dot: "violet", icon: "eye" },
];

const path = () => window.location.pathname.replace(/\/+$/, "") || "/";
const hash = () => window.location.hash;

/** True for the exact page (and section, when the link carries one). */
function isActive(href: string): boolean {
  const [page, section] = href.split("#");
  const target = page || "/";
  if (target !== path()) return false;
  if (href.includes("#")) return hash() === `#${section}`;
  if (target === "/") return hash() === "";
  return true;
}

export function Shell({ children, variant = "app" }: { children: ReactNode; variant?: "app" | "landing" }) {
  const [open, setOpen] = useState(false);
  const [, bump] = useState(0);
  useHashScroll();

  // hash changes don't re-render on their own, so the active pill would go stale
  useEffect(() => {
    const onHash = () => bump((n) => n + 1);
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  return (
    <div className={`shell shell--${variant}`}>
      <Sidebar />
      {variant === "app" && <TopBar open={open} onMenu={() => setOpen(true)} />}
      <main className="shell-main" id="main">
        {children}
      </main>
      <Tabs onMore={() => setOpen(true)} />
      <Sheet open={open} onClose={() => setOpen(false)} />
    </div>
  );
}

/** The mobile/tablet menu. Also used by the marketing nav on the landing page. */
export function Sheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    const previous = document.body.style.overflow;
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = previous; };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="sheet-wrap" role="dialog" aria-modal="true" aria-label="Menu">
      <button className="sheet-scrim" onClick={onClose} aria-label="Close menu" tabIndex={-1} />
      <div className="sheet">
        <div className="sheet-head">
          <a className="shell-brand" href="/"><span className="seal" aria-hidden>◆</span> Writ</a>
          <button className="round" onClick={onClose} aria-label="Close menu" autoFocus>✕</button>
        </div>
        <nav className="sheet-nav" aria-label="Sections">
          {GROUPS.map((g) => (
            <div className="side-group" key={g.title}>
              <p className="side-title">{g.title}</p>
              {g.items.map((i) => <Link key={i.href} item={i} />)}
            </div>
          ))}
        </nav>
        <p className="sheet-foot">QoreChain diana testnet · test tokens only.</p>
      </div>
    </div>
  );
}

function Sidebar() {
  return (
    <aside className="side">
      <a className="side-brand" href="/">
        <span className="seal" aria-hidden>◆</span>
        <span><b>Writ</b><em>sealed orders</em></span>
      </a>
      <nav className="side-nav" aria-label="Sections">
        {GROUPS.map((g) => (
          <div className="side-group" key={g.title}>
            <p className="side-title">{g.title}</p>
            {g.items.map((i) => <Link key={i.href} item={i} />)}
          </div>
        ))}
      </nav>
      <div className="side-foot">
        <Height />
        <span className="side-fine">QoreChain diana · testnet only</span>
      </div>
    </aside>
  );
}

function Link({ item }: { item: Item }) {
  const active = isActive(item.href);
  const jump = () => {
    const [, section] = item.href.split("#");
    if (!section) return;
    // same page, same hash: the browser has nothing to do, so scroll ourselves
    if ((item.href.split("#")[0] || "/") === path() && hash() === `#${section}`) {
      document.getElementById(section)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };
  return (
    <a
      className={`side-link${active ? " on" : ""}`}
      href={item.href}
      title={item.hint}
      aria-current={active ? "page" : undefined}
      target={item.external ? "_blank" : undefined}
      rel={item.external ? "noreferrer" : undefined}
      onClick={jump}
    >
      <span className={`dot ${item.dot}`} aria-hidden />
      <span className="side-label">{item.label}</span>
      {item.external && <span className="side-out" aria-hidden>↗</span>}
    </a>
  );
}

function TopBar({ onMenu, open }: { onMenu: () => void; open: boolean }) {
  const cta = path().startsWith("/console")
    ? { href: "/demo", label: "Demo" }
    : { href: "/console", label: "Console" };
  return (
    <div className="shell-top">
      <a className="shell-brand" href="/"><span className="seal" aria-hidden>◆</span> Writ</a>
      <div className="shell-top-actions">
        <button className="round" onClick={onMenu} aria-label="Open menu" aria-expanded={open} aria-haspopup="dialog">☰</button>
        <a className="pill solid" href={cta.href}>{cta.label}</a>
      </div>
    </div>
  );
}

function Tabs({ onMore }: { onMore: () => void }) {
  return (
    <nav className="tabs" aria-label="Quick navigation">
      {TABS.map((t) => {
        const active = isActive(t.href);
        return (
          <a key={t.href} href={t.href} className={active ? "on" : ""} aria-current={active ? "page" : undefined}>
            <Glyph name={t.icon} />
            <span>{t.label}</span>
          </a>
        );
      })}
      <button onClick={onMore} aria-haspopup="dialog">
        <Glyph name="more" />
        <span>More</span>
      </button>
    </nav>
  );
}

/** Restore fragment scrolling in a client-rendered page: the browser looks for
 *  #how before the landing has mounted, finds nothing, and leaves you at the top. */
function useHashScroll() {
  useEffect(() => {
    let late = 0;
    const go = () => {
      const id = window.location.hash.slice(1);
      if (!id) return;
      let tries = 0;
      const attempt = () => {
        const el = document.getElementById(id);
        if (el) el.scrollIntoView({ block: "start" });
        else if (tries++ < 24) window.setTimeout(attempt, 60);
      };
      attempt();
      window.clearTimeout(late);
      late = window.setTimeout(() => document.getElementById(id)?.scrollIntoView({ block: "start" }), 500);
    };
    go();
    window.addEventListener("hashchange", go);
    return () => { window.removeEventListener("hashchange", go); window.clearTimeout(late); };
  }, []);
}

/** Live testnet block height — the one number that proves the chain is up. */
export function Height() {
  const [h, setH] = useState<number | null>(null);
  useEffect(() => {
    const load = () => fetch("/lcd/cosmos/base/tendermint/v1beta1/blocks/latest")
      .then((r) => r.json()).then((j) => setH(Number(j.block?.header?.height ?? 0) || null)).catch(() => {});
    load();
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, []);
  return (
    <span className="height" title="Current testnet block height" aria-label={`Testnet block height ${h ?? "loading"}`}>
      <i />#{h ? h.toLocaleString("en-US") : "—"}
    </span>
  );
}

function Glyph({ name }: { name: IconName }) {
  const p = {
    fill: "none", stroke: "currentColor", strokeWidth: 1.6,
    strokeLinecap: "round" as const, strokeLinejoin: "round" as const,
  };
  return (
    <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true" focusable="false">
      {name === "home" && <path {...p} d="M3.8 10.6 12 4l8.2 6.6V20a.8.8 0 0 1-.8.8h-4.7v-5.9H9.3v5.9H4.6a.8.8 0 0 1-.8-.8z" />}
      {name === "play" && <path {...p} d="M8.4 5.6 18.6 12 8.4 18.4z" />}
      {name === "wallet" && <><path {...p} d="M4 8h13.3A2.7 2.7 0 0 1 20 10.7v6.6A2.7 2.7 0 0 1 17.3 20H6.7A2.7 2.7 0 0 1 4 17.3z" /><path {...p} d="M4 8V6.6A2.6 2.6 0 0 1 6.6 4h8.2" /><circle {...p} cx="16.2" cy="14" r="1.2" /></>}
      {name === "eye" && <><path {...p} d="M2.6 12S6.2 6.2 12 6.2 21.4 12 21.4 12 17.8 17.8 12 17.8 2.6 12 2.6 12z" /><circle {...p} cx="12" cy="12" r="2.6" /></>}
      {name === "list" && <path {...p} d="M5 7h9M5 12h14M5 17h6" />}
      {name === "receipt" && <><path {...p} d="M6 3.8h12v16.6l-3-2-3 2-3-2-3 2z" /><path {...p} d="M9 8.4h6M9 12.2h6" /></>}
      {name === "book" && <><path {...p} d="M4 5.6A2.6 2.6 0 0 1 6.6 3H20v15.4H6.6A2.6 2.6 0 0 0 4 21z" /><path {...p} d="M4 18.4V5.6" /></>}
      {name === "doc" && <><path {...p} d="M7 3.8h6.6L18 8.2v12H7z" /><path {...p} d="M13.6 3.8v4.4H18" /></>}
      {name === "code" && <path {...p} d="M9 8 5 12l4 4M15 8l4 4-4 4" />}
      {name === "link" && <><path {...p} d="M10.4 13.6a3.6 3.6 0 0 0 5.1 0l2.4-2.4a3.6 3.6 0 0 0-5.1-5.1l-1.2 1.2" /><path {...p} d="M13.6 10.4a3.6 3.6 0 0 0-5.1 0l-2.4 2.4a3.6 3.6 0 0 0 5.1 5.1l1.2-1.2" /></>}
      {name === "more" && <><circle {...p} cx="6" cy="12" r="1.1" /><circle {...p} cx="12" cy="12" r="1.1" /><circle {...p} cx="18" cy="12" r="1.1" /></>}
    </svg>
  );
}
