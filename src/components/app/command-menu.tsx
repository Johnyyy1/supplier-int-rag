"use client";

import { useEffect, useId, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ArrowUpRight, Clock3, FolderKanban, Plus, Search, Building2, FileText } from "lucide-react";
import { AppDialog } from "@/components/ui/app-dialog";
import { Button } from "@/components/ui/button";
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
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const projects = { ...(scenario === "empty" ? {} : projectNames), ...Object.fromEntries(drafts.map(p => [p.id, p.name])) };
  const projectItems = Object.entries(projects).map(([key, label]) => ({ key, label, href: `/projects/${key}`, icon: FolderKanban, group: "Projekty" }));
  const normalized = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("cs");
  const items = [
    { key: "create", label: "Nové porovnání", href: "", icon: Plus, group: "Akce" },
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
    else { router.push(item.href); requestAnimationFrame(() => document.getElementById("main")?.focus()); }
  }

  return <>
    <Button ref={trigger} variant="ghost" aria-label="Hledat v aplikaci" aria-keyshortcuts="Meta+k Control+k" onClick={() => { setQuery(""); setActive(0); setOpen(true); }} className="shell-search h-8 gap-2 px-2 text-muted-foreground">
      <Search className="size-4" aria-hidden="true" /><span className="hidden lg:inline">Hledat…</span><kbd className="hidden rounded border bg-background px-1 text-[11px] sm:inline">⌘K</kbd>
    </Button>
    <AppDialog open={open} onOpenChange={setOpen} title="Hledat v aplikaci" description="Projekty, stránky a rychlé akce" size="large"
      contentProps={{ className: "command-menu", onOpenAutoFocus: event => { event.preventDefault(); input.current?.focus(); }, onCloseAutoFocus: event => { event.preventDefault(); if (!creating) trigger.current?.focus(); } }}>
      <div className="flex items-center gap-3 border-y px-5 focus-within:shadow-[inset_0_-2px_0_var(--ring)]">
        <Search className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <input ref={input} role="combobox" aria-label="Hledat projekty a příkazy" aria-expanded="true" aria-autocomplete="list" aria-controls={`${id}-results`} aria-activedescendant={selected ? `${id}-${selected.key}` : undefined}
          value={query} onChange={event => { setQuery(event.target.value); setActive(0); }} placeholder="Název projektu nebo příkaz…" autoComplete="off" spellCheck={false}
          className="min-w-0 flex-1 bg-transparent py-4 text-base outline-none focus-visible:outline-none"
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setActive(previous => items.length ? (previous + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length : 0); }
            if (event.key === "Enter") { event.preventDefault(); choose(selected); }
          }} />
        <Button variant="ghost" size="sm" onClick={() => setOpen(false)} aria-label="Zavřít hledání">Esc</Button>
      </div>
      <div id={`${id}-results`} role="listbox" aria-label="Výsledky hledání" className="max-h-[min(380px,45dvh)] overflow-y-auto overscroll-contain p-2">
        {items.map((item, index) => <div key={item.key} role="presentation">
          {(index === 0 || items[index - 1].group !== item.group) && <p role="presentation" className="px-3 pt-3 pb-1.5 text-xs font-medium text-muted-foreground">{item.group}</p>}
          <div id={`${id}-${item.key}`} role="option" aria-selected={selected?.key === item.key} onPointerMove={() => setActive(index)} onClick={() => choose(item)}
            className="command-option flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 text-sm aria-selected:bg-accent aria-selected:text-accent-foreground">
            <item.icon className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" /><span className="min-w-0 flex-1 truncate">{item.label}</span><ArrowUpRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
          </div>
        </div>)}
        {!items.length && <p className="px-3 py-10 text-center text-sm text-muted-foreground">Žádné výsledky. Zkuste jiný název.</p>}
      </div>
      <div className="flex justify-between border-t px-5 py-3 text-xs text-muted-foreground"><span>↑ ↓ vybrat <span className="mx-2">↵ otevřít</span></span><span>Supplier Intelligence</span></div>
      <span role="status" className="sr-only">{items.length} výsledků</span>
    </AppDialog>
    <CreateProjectDialog open={creating} onOpenChange={setCreating} />
  </>;
}
