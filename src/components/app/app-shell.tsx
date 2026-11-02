"use client";

import {
  ChevronsUpDown,
  PanelLeftClose,
  PanelLeftOpen,
  Moon,
  Sun,
  ChevronRight,
  FlaskConical,
  LogOut,
  Menu,
  RotateCcw,
  Settings,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useRef, useState } from "react";
import { toast } from "sonner";
import { LogoMark, Wordmark } from "@/components/logo";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CommandMenu } from "./command-menu";
import { NAVIGATION } from "./shell-navigation";
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { demoActions, useDemoState, type DemoScenario } from "@/lib/demo/store";
import { cn } from "@/lib/utils";

function NavLink({
  item,
  active,
  collapsed,
  onNavigate,
}: {
  item: (typeof NAVIGATION)[number];
  active: boolean;
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const Icon = item.icon;
  const link = (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      aria-label={collapsed ? item.label : undefined}
      onClick={onNavigate}
      className={cn(
        "shell-nav relative flex min-h-9 items-center gap-2.5 rounded-md px-2.5 text-[13px]",
        active
          ? "bg-control font-medium text-foreground shadow-control after:absolute after:start-0 after:h-3.5 after:w-0.5 after:rounded-full after:bg-primary"
          : "text-muted-foreground hover:bg-accent hover:text-foreground",
        collapsed && "justify-center px-0",
      )}
    >
      <Icon className="size-4 shrink-0" strokeWidth={active ? 2 : 1.75} aria-hidden="true" />
      <span className={cn(collapsed && "sr-only")}>{item.label}</span>
    </Link>
  );
  if (!collapsed) return link;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right">
        {item.label}
      </TooltipContent>
    </Tooltip>
  );
}

function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

function WorkspaceHeader({ collapsed = false }: { collapsed?: boolean }) {
  return <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <button type="button" aria-label="Supplier Intelligence — Ukázkový prostor" className={cn("flex min-h-14 w-full items-center gap-2.5 rounded-lg px-2 text-start hover:bg-accent", collapsed && "justify-center px-0")}>
        <LogoMark className="size-8" />
        {!collapsed && <><span className="min-w-0 flex-1"><span className="block whitespace-nowrap text-[13px] font-semibold tracking-[-0.025em]">Supplier Intelligence</span><span className="block text-xs text-muted-foreground">Ukázkový prostor</span></span><ChevronsUpDown className="size-3.5 text-muted-foreground" aria-hidden="true" /></>}
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent className="w-64" sideOffset={6}>
      <DropdownMenuLabel>Pracovní prostor</DropdownMenuLabel>
      <DropdownMenuItem asChild><Link href="/dashboard"><LogoMark className="size-5" />Ukázkový prostor<span className="ml-auto text-xs text-muted-foreground">Demo</span></Link></DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem asChild><Link href="/settings"><Settings aria-hidden="true" />Nastavení prostoru</Link></DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>;
}

function Sidebar({ collapsed, onToggle }: { collapsed: boolean; onToggle: (keyboard: boolean) => void }) {
  const pathname = usePathname();
  return <aside className={cn("hidden shrink-0 flex-col bg-sidebar px-2 pb-3 pt-2 lg:flex", collapsed ? "w-16" : "w-60")}>
    <WorkspaceHeader collapsed={collapsed} />
    <div className="my-3 h-px bg-border/70 mx-2" />
    <nav aria-label="Hlavní navigace" className="flex flex-col gap-1">
      {NAVIGATION.slice(0, 4).map(item => <NavLink key={item.href} item={item} active={isActive(pathname, item.href)} collapsed={collapsed} />)}
    </nav>
    <div className="mt-auto space-y-1 pt-6">
      <NavLink item={NAVIGATION[4]} active={isActive(pathname, "/settings")} collapsed={collapsed} />
      <div className={cn("flex items-center gap-2 rounded-md px-2 py-2", collapsed && "justify-center px-0")}>
        <ProfileMenu />{!collapsed && <span className="min-w-0 text-xs"><span className="block font-medium">Jana Nováková</span><span className="text-muted-foreground">Ukázkový účet</span></span>}
      </div>
      <Tooltip><TooltipTrigger asChild><Button variant="ghost" onClick={event => onToggle(event.detail === 0)} aria-expanded={!collapsed} aria-controls="shell-content" aria-label={collapsed ? "Rozbalit postranní panel" : "Sbalit postranní panel"} className={cn("h-9 w-full justify-start px-2.5 text-xs text-muted-foreground", collapsed && "justify-center px-0")}>
        {collapsed ? <PanelLeftOpen aria-hidden="true" /> : <PanelLeftClose aria-hidden="true" />}{!collapsed && "Sbalit panel"}
      </Button></TooltipTrigger><TooltipContent side="right">{collapsed ? "Rozbalit panel" : "Sbalit panel"}</TooltipContent></Tooltip>
    </div>
  </aside>;
}

function MobileNavigation() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="ghost" size="icon" className="-ms-1 size-10 lg:hidden" aria-label="Otevřít navigaci">
          <Menu className="size-5" strokeWidth={1.75} aria-hidden="true" />
        </Button>
      </SheetTrigger>
      <SheetContent side="left" className="mobile-navigation w-72 gap-0 p-0">
        <SheetTitle className="flex min-h-16 items-center border-b px-4 text-sm font-medium">
          <Wordmark />
        </SheetTitle>
        <SheetDescription className="sr-only">Hlavní navigace aplikace</SheetDescription>
        <div className="px-4 py-3 text-xs text-muted-foreground">Ukázkový prostor · Demo</div>
        <nav aria-label="Hlavní navigace" className="flex flex-col gap-1 p-2">
          {NAVIGATION.map((item) => (
            <NavLink
              key={item.href}
              item={item}
              active={isActive(pathname, item.href)}
              onNavigate={() => setOpen(false)}
            />
          ))}
        </nav>
        <div className="mt-auto border-t p-4"><ProfileMenu /></div>
      </SheetContent>
    </Sheet>
  );
}

function useBreadcrumbs(pathname: string, projectNames: Record<string, string>) {
  const { drafts } = useDemoState();
  const projectsCrumb = { label: "Projekty", href: "/projects" };
  if (pathname === "/projects/new") return [projectsCrumb, { label: "Nové porovnání" }];
  const projectId = pathname.match(/^\/projects\/([^/]+)/)?.[1];
  if (projectId) {
    const name = projectNames[projectId] ?? drafts.find((draft) => draft.id === projectId)?.name ?? "Projekt";
    return [projectsCrumb, { label: name }];
  }
  const current = NAVIGATION.find((item) => isActive(pathname, item.href));
  return [{ label: current?.label ?? "Stránka" }];
}

function Breadcrumbs({ projectNames }: { projectNames: Record<string, string> }) {
  const pathname = usePathname();
  const crumbs = useBreadcrumbs(pathname, projectNames);
  return (
    <nav aria-label="Drobečková navigace" className="min-w-0 flex-1">
      <ol className="flex min-w-0 items-center gap-1 text-sm">
        {crumbs.map((crumb, index) =>
          "href" in crumb && crumb.href ? (
            <li key={crumb.label} className="hidden shrink-0 items-center gap-1 sm:flex">
              <Link href={crumb.href} className="text-muted-foreground transition-colors duration-150 hover:text-foreground">
                {crumb.label}
              </Link>
              <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
            </li>
          ) : (
            <li key={index} aria-current="page" title={crumb.label} className="min-w-0 truncate font-medium">
              {crumb.label}
            </li>
          ),
        )}
      </ol>
    </nav>
  );
}

const SCENARIOS: { value: DemoScenario; label: string }[] = [
  { value: "normal", label: "Běžná data" },
  { value: "empty", label: "Prázdný prostor" },
  { value: "loading", label: "Načítání" },
  { value: "error", label: "Chyba načtení" },
];

function ProfileMenu() {
  const { scenario } = useDemoState();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Uživatelská nabídka: Jana Nováková"
          className="relative grid size-8 shrink-0 place-items-center rounded-full bg-ink text-[0.6875rem] font-medium text-ink-foreground transition-[scale] duration-150 before:absolute before:-inset-1 before:content-[''] enabled:active:not-focus-visible:scale-[0.96] motion-reduce:enabled:active:scale-100"
        >
          JN
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="font-normal">
          <span className="block text-sm font-medium text-foreground">Jana Nováková</span>
          <span className="block text-xs text-muted-foreground">Ukázkový účet, přihlášení zatím není zapojeno</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/settings">
            <Settings aria-hidden="true" />
            Nastavení
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => document.documentElement.classList.toggle("dark")}>
          <Sun className="hidden dark:block" aria-hidden="true" /><Moon className="dark:hidden" aria-hidden="true" />Přepnout světlý / tmavý vzhled
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <FlaskConical aria-hidden="true" className="size-4 text-muted-foreground" />
            Ukázkový stav
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup
              value={scenario}
              onValueChange={(value) => demoActions.setScenario(value as DemoScenario)}
            >
              {SCENARIOS.map((item) => (
                <DropdownMenuRadioItem key={item.value} value={item.value}>
                  {item.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuItem
          onSelect={() => {
            demoActions.reset();
            toast("Ukázková data obnovena");
          }}
        >
          <RotateCcw aria-hidden="true" />
          Obnovit ukázková data
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/">
            <LogOut aria-hidden="true" />
            Ukončit demo
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function DemoIndicator() {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-muted px-2 text-xs font-medium text-muted-foreground"
        >
          <FlaskConical className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          <span className="max-sm:hidden">Ukázkový prostor</span>
          <span className="sm:hidden">Demo</span>
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-64 text-balance">
        Dodavatelé, ceny i dokumenty jsou smyšlené. Změny se ukládají jen v tomto prohlížeči.
      </TooltipContent>
    </Tooltip>
  );
}

export function AppShell({
  projectNames,
  children,
}: {
  projectNames: Record<string, string>;
  children: React.ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  function toggleSidebar(keyboard: boolean) {
    setCollapsed(value => !value);
    if (!keyboard && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const style = getComputedStyle(document.documentElement);
      content.current?.getAnimations().forEach(animation => animation.cancel());
      content.current?.animate([{ transform: `translateX(${collapsed ? -176 : 176}px)` }, { transform: "translateX(0)" }], { duration: parseFloat(style.getPropertyValue("--duration-overlay")), easing: style.getPropertyValue("--ease-out-strong").trim() });
    }
  }
  return (
    <div id="app-shell" className="flex h-dvh bg-background">
      <a
        href="#main"
        className="fixed start-3 top-3 z-50 -translate-y-16 rounded-md bg-ink px-3 py-2 text-sm text-ink-foreground focus-visible:translate-y-0"
      >
        Přejít na obsah
      </a>
      <Suspense><Sidebar collapsed={collapsed} onToggle={toggleSidebar} /></Suspense>
      <div ref={content} id="shell-content" className="shell-content flex min-w-0 flex-1 flex-col md:my-2 md:me-2 md:overflow-hidden md:rounded-xl md:border md:bg-background">
        <header className="shell-topbar flex min-h-13 shrink-0 items-center gap-2 border-b bg-card px-3 sm:gap-3 md:px-6">
          {/* Each pathname reader gets its own boundary so the shell itself stays static (Next 16). */}
          <Suspense>
            <MobileNavigation />
          </Suspense>
          <Suspense fallback={<div className="min-w-0 flex-1" />}>
            <Breadcrumbs projectNames={projectNames} />
          </Suspense>
          <Suspense>
            <CommandMenu projectNames={projectNames} />
          </Suspense>
          <DemoIndicator />
          <ProfileMenu />
        </header>
        <main id="main" tabIndex={-1} className="shell-main min-h-0 flex-1 overflow-y-auto overscroll-contain outline-none focus-visible:outline-offset-[-3px]">
          {children}
        </main>
      </div>
    </div>
  );
}
