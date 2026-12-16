"use client";

import {
  ChevronsUpDown,
  ChevronDown,
  Plus,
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
import { authApi } from "@/components/auth/auth-api";
import { createContext, useContext, useEffect, Suspense, useId, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { LogoMark } from "@/components/logo";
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
import { CreateProjectDialog } from "./create-project-dialog";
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
  const pathname = usePathname();
  const Icon = item.icon;
  const link = (
    <Link
      href={item.href}
      aria-current={active ? pathname === item.href ? "page" : "location" : undefined}
      aria-label={collapsed ? item.label : undefined}
      onClick={onNavigate}
      className={cn(
        "shell-nav relative flex min-h-10 items-center gap-2.5 rounded-lg px-3 text-[13px]",
        active
          ? "shell-nav-selected font-medium text-foreground"
          : "text-muted-foreground hover:bg-accent hover:text-foreground",
        collapsed && "shell-nav-collapsed",
      )}
    >
      <Icon className="size-4 shrink-0" strokeWidth={active ? 2 : 1.75} aria-hidden="true" />
      <span className="sidebar-label whitespace-nowrap">{item.label}</span>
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

type Workspace = { id: string; name: string };
type AccountInfo = { name: string; workspace?: Workspace; spaces: Workspace[] };
const Account = createContext<AccountInfo | null>(null);

function WorkspaceHeader({ collapsed = false }: { collapsed?: boolean }) {
  const account = useContext(Account);
  const label = account?.workspace?.name ?? (account ? "Pracovní prostor" : "Ukázkový prostor");
  async function switchWorkspace(id: string) {
    try {
      const result = await authApi("/organization/set-active", { organizationId: id });
      // Discard all client and router state when changing tenants.
      if (result.ok) return window.location.assign(new URL("/dashboard", window.location.origin));
    } catch { /* Show the same recovery message on network failure. */ }
    toast.error("Prostor se nepodařilo přepnout. Zkuste to znovu.");
  }
  return <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <button type="button" aria-label={`Supplier Intelligence — ${label}`} className={cn("workspace-trigger flex min-h-14 w-full items-center gap-2.5 rounded-lg px-2 text-start hover:bg-accent", collapsed && "justify-center px-0")}>
        <LogoMark className="size-8 shrink-0" />
        {!collapsed && <><span className="min-w-0 flex-1"><span className="block whitespace-nowrap text-[13px] font-semibold tracking-[-0.025em]">Supplier Intelligence</span><span className="block truncate text-xs text-muted-foreground">{label}</span></span><ChevronsUpDown className="size-3.5 text-muted-foreground" aria-hidden="true" /></>}
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent className="w-64" sideOffset={6}>
      <DropdownMenuLabel>Pracovní prostor</DropdownMenuLabel>
      <DropdownMenuItem asChild><Link href="/dashboard"><LogoMark className="size-5" />{label}</Link></DropdownMenuItem>
      {account?.spaces.filter(space => space.id !== account.workspace?.id).map(space => (
        <DropdownMenuItem key={space.id} onSelect={() => void switchWorkspace(space.id)}>{space.name}</DropdownMenuItem>
      ))}
      <DropdownMenuSeparator />
      <DropdownMenuItem asChild><Link href="/settings"><Settings aria-hidden="true" />Nastavení prostoru</Link></DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>;
}

function SidebarNavigation({ projectNames, collapsed = false, onNavigate }: { projectNames: Record<string, string>; collapsed?: boolean; onNavigate?: () => void }) {
  const pathname = usePathname();
  const { drafts, scenario } = useDemoState();
  const [expanded, setExpanded] = useState(true);
  const [creating, setCreating] = useState(false);
  const projectsId = useId();
  const projects = scenario === "normal" ? Object.entries({ ...Object.fromEntries(drafts.map(draft => [draft.id, draft.name])), ...projectNames }) : [];
  const current = pathname.match(/^\/projects\/([^/]+)/)?.[1];
  const visibleProjects = [...projects.filter(([id]) => id === current), ...projects.filter(([id]) => id !== current)].slice(0, 3);
  return <nav aria-label="Hlavní navigace" className="sidebar-navigation min-h-0 flex-1 overflow-y-auto overscroll-contain">

    <NavLink item={NAVIGATION[0]} active={isActive(pathname, "/dashboard")} collapsed={collapsed} onNavigate={onNavigate} />
    <div className="project-nav-row relative mt-1">
      <NavLink item={NAVIGATION[1]} active={isActive(pathname, "/projects")} collapsed={collapsed} onNavigate={onNavigate} />
      {!collapsed && <div className="absolute end-1 top-1 flex items-center gap-0.5">
        <Tooltip><TooltipTrigger asChild><button type="button" className="sidebar-action project-create" aria-label="Přidat projekt" onClick={() => setCreating(true)}><Plus className="size-3.5" aria-hidden="true" /></button></TooltipTrigger><TooltipContent side="right">Nové porovnání</TooltipContent></Tooltip>
        {visibleProjects.length > 0 && <button type="button" className="sidebar-action" aria-label={expanded ? "Skrýt projekty" : "Zobrazit projekty"} aria-expanded={expanded} aria-controls={projectsId} onClick={() => setExpanded(value => !value)}><ChevronDown className="project-chevron size-3.5" data-expanded={expanded} aria-hidden="true" /></button>}
      </div>}
    </div>
    <div id={projectsId} className="sidebar-projects" data-open={expanded && !collapsed && visibleProjects.length > 0} inert={!expanded || collapsed}>
      <div className="min-h-0 overflow-hidden">
        <div className="project-rail">
          <div className="px-3 pb-1 pt-2 text-[11px] text-muted-foreground">Projekty v prostoru</div>
          {visibleProjects.map(([id, name]) => <Tooltip key={id}><TooltipTrigger asChild><Link href={`/projects/${id}`} onClick={onNavigate} aria-current={id === current ? "page" : undefined} className="project-branch relative flex min-h-9 items-center rounded-md px-3 text-xs text-muted-foreground"><span className="truncate">{name}</span></Link></TooltipTrigger><TooltipContent side="right" className="max-w-72">{name}</TooltipContent></Tooltip>)}
        </div>
      </div>
    </div>
    <div className="mt-1"><NavLink item={NAVIGATION[6]} active={isActive(pathname, "/procurement")} collapsed={collapsed} onNavigate={onNavigate} /></div>
    <div className="mt-1"><NavLink item={NAVIGATION[5]} active={isActive(pathname, "/copilot")} collapsed={collapsed} onNavigate={onNavigate} /></div>
    <div className="sidebar-group-label mt-6">Podklady</div>
    <div className="space-y-1">{NAVIGATION.slice(2, 4).map(item => <NavLink key={item.href} item={item} active={isActive(pathname, item.href)} collapsed={collapsed} onNavigate={onNavigate} />)}</div>
    <CreateProjectDialog open={creating} onOpenChange={setCreating} />
  </nav>;
}

function Sidebar({ collapsed, onToggle, projectNames }: { collapsed: boolean; onToggle: () => void; projectNames: Record<string, string> }) {
  const pathname = usePathname();
  return <aside id="desktop-sidebar" aria-label="Postranní panel" data-collapsed={collapsed} className="premium-sidebar hidden shrink-0 flex-col px-2.5 pb-3 pt-3 lg:flex">
    <div className="mb-4">
      <WorkspaceHeader collapsed={collapsed} />
      <div className="mt-2 flex h-7 items-center justify-between px-2">
        <span className="sidebar-label whitespace-nowrap text-[10px] font-medium tracking-[0.08em] text-muted-foreground uppercase">Navigace</span>
        <Tooltip><TooltipTrigger asChild><button type="button" onClick={onToggle} aria-expanded={!collapsed} aria-controls="desktop-sidebar" aria-label={collapsed ? "Rozbalit postranní panel" : "Sbalit postranní panel"} className="sidebar-action shrink-0">{collapsed ? <PanelLeftOpen className="size-4" aria-hidden="true" /> : <PanelLeftClose className="size-4" aria-hidden="true" />}</button></TooltipTrigger><TooltipContent side="right">{collapsed ? "Rozbalit panel" : "Sbalit panel"}</TooltipContent></Tooltip>
      </div>
    </div>
    <SidebarNavigation projectNames={projectNames} collapsed={collapsed} />
    <div className="sidebar-bottom mt-auto space-y-3 pt-4">
      <NavLink item={NAVIGATION[4]} active={isActive(pathname, "/settings")} collapsed={collapsed} />
      <ProfileMenu panel collapsed={collapsed} />
    </div>
  </aside>;
}

function MobileNavigation({ projectNames }: { projectNames: Record<string, string> }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [lastPathname, setLastPathname] = useState(pathname);
  if (lastPathname !== pathname) {
    setLastPathname(pathname);
    setOpen(false);
  }
  return <Sheet open={open} onOpenChange={setOpen}>
    <SheetTrigger asChild><Button variant="ghost" size="icon" className="-ms-1 size-10 lg:hidden" aria-label="Otevřít navigaci"><Menu className="size-5" strokeWidth={1.75} aria-hidden="true" /></Button></SheetTrigger>
    <SheetContent side="left" className="mobile-navigation w-72 gap-0 bg-sidebar p-3 pt-12">
      <SheetTitle className="sr-only">Supplier Intelligence</SheetTitle>
      <SheetDescription className="sr-only">Hlavní navigace aplikace</SheetDescription>
      <div className="mb-5"><WorkspaceHeader /></div>
      <SidebarNavigation projectNames={projectNames} onNavigate={() => setOpen(false)} />
      <div className="space-y-3 pt-4"><NavLink item={NAVIGATION[4]} active={isActive(pathname, "/settings")} onNavigate={() => setOpen(false)} /><ProfileMenu panel /></div>
    </SheetContent>
  </Sheet>;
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
  if (pathname.startsWith("/procurement/")) return [{ label: "Nákup", href: "/procurement" }, { label: "Nákupní požadavek" }];
  if (pathname.startsWith("/documents/")) return [{ href: "/documents", label: "Dokumenty" }, { label: "Detail dokumentu" }];
  if (pathname.startsWith("/suppliers/")) return [{ href: "/suppliers", label: "Dodavatelé" }, { label: "Detail dodavatele" }];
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

function ProfileMenu({ panel = false, collapsed = false }: { panel?: boolean; collapsed?: boolean }) {
  const { scenario } = useDemoState();
  const account = useContext(Account);
  const name = account?.name || "Ukázkový účet";
  const subtitle = account?.workspace?.name ?? "Supplier Intelligence";
  const initials = name.split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Uživatelská nabídka: ${name}`}
          title={collapsed ? name : undefined}
          className={panel ? "sidebar-account flex min-h-14 w-full items-center gap-2.5 rounded-xl border border-border bg-control p-2 text-start shadow-control" : "relative grid size-8 shrink-0 place-items-center rounded-full bg-ink text-[0.6875rem] font-medium text-ink-foreground"}
        >
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-ink text-[11px] font-medium text-ink-foreground">{initials}</span>
          {panel && !collapsed && <><span className="min-w-0 flex-1"><span className="block truncate text-xs font-medium">{name}</span><span className="block truncate text-[11px] text-muted-foreground">{subtitle}</span></span><ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" /></>}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side={panel ? "top" : "bottom"} sideOffset={8} className="w-60 overscroll-contain">
        <DropdownMenuLabel className="font-normal">
          <span className="block text-sm font-medium text-foreground">{name}</span>
          <span className="block text-xs text-muted-foreground">{subtitle}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/settings">
            <Settings aria-hidden="true" />
            Nastavení
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => {
          const dark = document.documentElement.classList.toggle("dark");
          try { localStorage.setItem("si.theme", dark ? "dark" : "light"); } catch { /* Session only. */ }
        }}>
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
          <Link href={account ? "/settings#account-heading" : "/"}>
            <LogOut aria-hidden="true" />
            {account ? "Správa účtu" : "Ukončit demo"}
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function DemoIndicator() {
  const account = useContext(Account);
  if (account) return null;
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
        Ukázková data se ukládají v tomto prohlížeči. Vlastní nahrané soubory se ukládají na serveru.
      </TooltipContent>
    </Tooltip>
  );
}

let sidebarCollapsed = false;
let sidebarStorageAvailable = true;
function subscribeSidebar(listener: () => void) {
  window.addEventListener("storage", listener);
  window.addEventListener("sidebar-preference", listener);
  return () => { window.removeEventListener("storage", listener); window.removeEventListener("sidebar-preference", listener); };
}
function getSidebarSnapshot() {
  if (!sidebarStorageAvailable) return sidebarCollapsed;
  try { sidebarCollapsed = localStorage.getItem("supplier-intelligence.sidebar") === "true"; } catch { /* Use the session preference. */ }
  return sidebarCollapsed;
}

export function AppShell({
  account,
  projectNames,
  children,
}: {
  projectNames: Record<string, string>;
  children: React.ReactNode;
  account: AccountInfo | null;
}) {
  useEffect(() => {
    try { document.documentElement.classList.toggle("dark", localStorage.getItem("si.theme") === "dark"); } catch { /* Storage is optional. */ }
  }, []);
  const collapsed = useSyncExternalStore(subscribeSidebar, getSidebarSnapshot, () => false);
  function toggleSidebar() {
    sidebarCollapsed = !collapsed;
    try { localStorage.setItem("supplier-intelligence.sidebar", String(sidebarCollapsed)); } catch { sidebarStorageAvailable = false; }
    window.dispatchEvent(new Event("sidebar-preference"));
  }
  return (
    <Account.Provider value={account}>
    <div id="app-shell" className="flex h-dvh bg-background">
      <a
        href="#main"
        className="fixed start-3 top-3 z-50 -translate-y-16 rounded-md bg-ink px-3 py-2 text-sm text-ink-foreground focus-visible:translate-y-0"
      >
        Přejít na obsah
      </a>
      <Suspense><Sidebar collapsed={collapsed} onToggle={toggleSidebar} projectNames={projectNames} /></Suspense>
      <div id="shell-content" className="shell-content flex min-w-0 flex-1 flex-col md:overflow-hidden md:border-s md:bg-background">
        <header className="shell-topbar flex min-h-13 shrink-0 items-center gap-2 border-b bg-card px-3 sm:gap-3 md:px-6">
          {/* Each pathname reader gets its own boundary so the shell itself stays static (Next 16). */}
          <Suspense>
            <MobileNavigation projectNames={projectNames} />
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
    </Account.Provider>
  );
}
