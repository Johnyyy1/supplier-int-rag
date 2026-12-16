"use client";

import { useEffect, useId, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Dialog } from "@base-ui/react/dialog";
import { ArrowUpRight, Clock3, CornerDownLeft, FolderKanban, Moon, Plus, Search, Building2, FileText, MessagesSquare } from "lucide-react";
import { useTheme } from "next-themes";
import { useShell } from "./shell-context";
import { useDemoState } from "@/lib/demo/store";
import { CreateProjectDialog } from "./create-project-dialog";
import { useRecords } from "@/components/records/use-records";
import { NAVIGATION } from "./shell-navigation";

export function CommandMenu({ projectNames }: { projectNames: Record<string, string> }) {
  const router = useRouter();
  const records = useRecords();
  const pathname = usePathname();
  const { drafts, scenario } = useDemoState();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [history, setHistory] = useState<{ pathname: string; recent: string[] }>({ pathname: "", recent: [] });
  const recent = history.recent;
  if (history.pathname !== pathname) {
    const key = pathname.match(/^\/projects\/([^/]+)$/)?.[1];
    setHistory({ pathname, recent: key && key !== "new" ? [key, ...recent.filter(value => value !== key)].slice(0, 4) : recent });
  }
  const input = useRef<HTMLInputElement>(null);
  const { setCopilotOpen } = useShell();
  const { resolvedTheme, setTheme } = useTheme();
  const id = useId();
  const projects = { ...(scenario === "empty" ? {} : projectNames), ...Object.fromEntries(drafts.map(p => [p.id, p.name])) };
  const projectItems = Object.entries(projects).map(([key, label]) => ({ key, label, href: `/projects/${key}`, icon: FolderKanban, group: "Projekty" }));
  const normalized = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("cs");
  const items = [
    { key: "create", label: "Nové porovnání", href: "", icon: Plus, group: "Akce" },
    { key: "copilot", label: "Zeptat se Copilota", href: "", icon: MessagesSquare, group: "Akce", hint: "⌘J" },
    { key: "theme", label: resolvedTheme === "dark" ? "Přepnout na světlý vzhled" : "Přepnout na tmavý vzhled", href: "", icon: Moon, group: "Akce" },
    ...(!query ? recent.filter(key => key in projects).map(key => ({ key: `recent-${key}`, label: projects[key], href: `/projects/${key}`, icon: Clock3, group: "Nedávno otevřené" })) : []),
    ...NAVIGATION.map(item => ({ ...item, key: item.href, group: "Navigace" })),
    ...projectItems,
    ...records.suppliers.map(s => ({ key: `supplier-${s.id}`, label: s.name, href: `/suppliers/${encodeURIComponent(s.id)}`, icon: Building2, group: "Dodavatelé" })),
    ...records.documents.map(d => ({ key: `document-${d.id}`, label: d.filename, href: `/documents/${d.id}`, icon: FileText, group: "Dokumenty" })),
  ].filter(item => normalized(item.label).includes(normalized(query.trim())));
  const selected = items[Math.min(active, Math.max(0, items.length - 1))];

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k" && !event.isComposing) {
        event.preventDefault();
        // Do not layer the palette over a form with unsaved input.
        if (document.querySelector('[role="dialog"]') && !document.querySelector(".command-menu")) return;
        setQuery(""); setActive(0); setOpen(value => !value);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (open) document.getElementById(`${id}-${selected?.key}`)?.scrollIntoView({ block: "nearest" });
  }, [open, id, selected?.key]);

  function choose(item: typeof selected) {
    if (!item) return;
    setOpen(false);
    if (item.key === "create") setCreating(true);
    else if (item.key === "copilot") setCopilotOpen(true);
    else if (item.key === "theme") setTheme(resolvedTheme === "dark" ? "light" : "dark");
    else { router.push(item.href); requestAnimationFrame(() => document.getElementById("main")?.focus()); }
  }

  return <>
    <button type="button" aria-label="Hledat v aplikaci" aria-keyshortcuts="Meta+k Control+k" onClick={() => { setQuery(""); setActive(0); setOpen(true); }}
      className="press solid flex h-9 shrink-0 items-center gap-2 rounded-full ps-3 pe-1.5 text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-md:size-9 max-md:justify-center max-md:p-0 md:w-56 xl:w-72">
      <Search className="size-4 shrink-0" aria-hidden="true" /><span className="flex-1 text-start max-md:hidden">Hledat…</span><kbd className="h-6 rounded-full bg-hover px-2 font-sans text-[11px] leading-6 max-md:hidden">⌘K</kbd>
    </button>
    <Dialog.Root open={open} onOpenChange={(next) => setOpen(next)}>
      <Dialog.Portal>
        <Dialog.Backdrop onMouseDown={(event) => event.preventDefault()} className="dialog-backdrop fixed inset-0 z-50 bg-[#0b1020]/25 dark:bg-black/50" />
        <Dialog.Popup initialFocus={input} className="command-menu popover glass-thick fixed top-[max(12dvh,72px)] left-1/2 z-50 flex max-h-[min(560px,76dvh)] w-[min(640px,calc(100%-1.5rem))] -translate-x-1/2 flex-col overflow-hidden rounded-[22px] outline-none">
          <Dialog.Title className="sr-only">Hledat v aplikaci</Dialog.Title>
          <Dialog.Description className="sr-only">Projekty, stránky a rychlé akce</Dialog.Description>
          <div className="flex items-center gap-3 border-b border-hairline-strong px-4">
            <Search className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <input ref={input} role="combobox" aria-label="Hledat projekty a příkazy" aria-expanded="true" aria-autocomplete="list" aria-controls={`${id}-results`} aria-activedescendant={selected ? `${id}-${selected.key}` : undefined}
              value={query} onChange={event => { setQuery(event.target.value); setActive(0); }} placeholder="Název projektu, dokumentu nebo příkaz…" autoComplete="off" spellCheck={false}
              className="h-14 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground"
              onKeyDown={event => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setActive(previous => items.length ? (previous + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length : 0); }
                if (event.key === "Enter") { event.preventDefault(); choose(selected); }
              }} />
            <Dialog.Close className="press h-7 rounded-full bg-hover px-2.5 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring" aria-label="Zavřít hledání">Esc</Dialog.Close>
          </div>
          <div id={`${id}-results`} role="listbox" aria-label="Výsledky hledání" className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
            {items.map((item, index) => <div key={item.key} role="presentation">
              {(index === 0 || items[index - 1].group !== item.group) && <p role="presentation" className="px-3 pt-3 pb-1.5 text-xs font-medium text-muted-foreground">{item.group}</p>}
              <div id={`${id}-${item.key}`} role="option" aria-selected={selected?.key === item.key} onPointerMove={() => setActive(index)} onClick={() => choose(item)}
                className="command-option flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-3 text-sm aria-selected:bg-panel aria-selected:shadow-control">
                <item.icon className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" /><span className="min-w-0 flex-1 truncate">{item.label}</span>
                {"hint" in item && item.hint ? <kbd className="font-sans text-xs text-muted-foreground">{item.hint}</kbd> : <ArrowUpRight className="size-3.5 text-muted-foreground" aria-hidden="true" />}
              </div>
            </div>)}
            {!items.length && <p className="px-3 py-10 text-center text-sm text-muted-foreground">Žádné výsledky. Zkuste jiný název.</p>}
          </div>
          <div className="flex items-center justify-between border-t border-hairline-strong px-4 py-2.5 text-xs text-muted-foreground">
            <span className="flex items-center gap-3"><span>↑ ↓ vybrat</span><span className="inline-flex items-center gap-1"><CornerDownLeft className="size-3" aria-hidden="true" />otevřít</span></span>
            <span>⌘K kdekoli</span>
          </div>
          <span role="status" className="sr-only">{items.length} výsledků</span>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
    <CreateProjectDialog open={creating} onOpenChange={setCreating} />
  </>;
}
