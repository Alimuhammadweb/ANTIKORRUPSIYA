"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, Home } from "lucide-react";
import { useDropdown } from "./use-dropdown";
type Lk = { href: string; text: string };
const item = "rounded-lg px-3 py-2 text-sm font-semibold outline-none transition-colors hover:bg-band hover:text-brand-ink focus-visible:ring-2 focus-visible:ring-accent";
/** One collapsible menu (button + panel). Opens and closes on click; Escape, outside click, focus leaving and navigation close it; arrow keys move between items. */
function Drop({ label, items, active, pill, cols = 1, footer, hideFrom }: { label: string; items: (Lk & { only?: "narrow" })[]; active: boolean; pill: (a: boolean) => string; cols?: 1 | 2; footer?: Lk; hideFrom?: string }) {
  const { open, setOpen, ref, onKeyDown, onBlur } = useDropdown(), id = `dd-${label.replace(/\W+/g, "")}`;
  return (
    <li className={hideFrom}><div ref={ref} onKeyDown={onKeyDown} onBlur={onBlur} className="relative">
      <button type="button" data-trigger aria-haspopup="true" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className={pill(active || open) + (open && !active ? " !bg-white/10" : "")}>{label}<ChevronDown className={`size-4 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden /></button>
      {open && (
        <div id={id} role="group" aria-label={label} className={`menu-panel absolute left-0 top-full z-[60] mt-1.5 max-w-[92vw] p-1.5 ${cols === 2 ? "w-[27rem]" : "w-64"}`}>
          <ul className={`grid max-h-[70vh] gap-0.5 overflow-y-auto ${cols === 2 ? "grid-cols-2" : ""}`}>{items.map((c) => <li key={c.href} className={c.only === "narrow" ? "xl:hidden" : ""}><Link href={c.href} data-item className={`block ${item}`}>{c.text}</Link></li>)}</ul>
          {footer && <Link href={footer.href} data-item className="mt-1 flex items-center justify-between rounded-lg border-t border-rule px-3 pb-1.5 pt-2.5 text-sm font-bold text-brand-ink outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent">{footer.text} <span aria-hidden>→</span></Link>}
        </div>)}
    </div></li>
  );
}
/** Desktop primary navigation (compact): main links, "Rubrics" and "More" dropdowns. The three editorial sections sit in the bar on wide screens and move into "More" below 1280px. */
export function NavMenu({ nav, rubricsLabel, moreLabel, allLabel }: { nav: { home: string; main: Lk[]; wide: Lk[]; rubrics: Lk[]; more: Lk[]; allRubrics: string }; rubricsLabel: string; moreLabel: string; allLabel: string }) {
  const path = usePathname() ?? "", on = (h: string) => (h === nav.home ? path === h : path === h || path.startsWith(`${h}/`));
  const pill = (a: boolean) => `inline-flex h-[2.15rem] items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-[14px] font-semibold transition-colors xl:px-3.5 xl:text-[14.5px] ${a ? "bg-gradient-to-br from-[#1264e6] to-[#0b469f] text-white shadow-[0_4px_14px_-4px_rgb(20_86_214/.7)]" : "text-white/95 hover:bg-white/10 hover:text-white"}`;
  const root = nav.home === "/" ? "" : nav.home, rubOn = path.startsWith(`${root}/category`) || path === nav.allRubrics, moreOn = nav.more.some((m) => on(m.href)) || nav.wide.some((m) => on(m.href));
  return (
    <ul className="flex items-center gap-0.5">
      {nav.main.map((l) => <li key={l.href}><Link href={l.href} aria-current={on(l.href) ? "page" : undefined} className={pill(on(l.href))}>{l.href === nav.home && <Home className="size-[17px]" aria-hidden />}{l.text}</Link></li>)}
      {nav.wide.map((l) => <li key={l.href} className="hidden xl:block"><Link href={l.href} aria-current={on(l.href) ? "page" : undefined} className={pill(on(l.href))}>{l.text}</Link></li>)}
      <Drop label={rubricsLabel} items={nav.rubrics} active={rubOn} pill={pill} cols={2} footer={{ href: nav.allRubrics, text: allLabel }} />
      <Drop label={moreLabel} items={[...nav.wide.map((l) => ({ ...l, only: "narrow" as const })), ...nav.more]} active={moreOn} pill={pill} />
    </ul>
  );
}
