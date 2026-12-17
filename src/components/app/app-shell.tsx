"use client";

import {
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  FlaskConical,
  LogOut,
  Moon,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RotateCcw,
  Settings,
  Sun,
  UserRound,
} from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useTheme } from "next-themes";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, Suspense, useContext, useEffect, useId, useState, useSyncExternalStore, type ReactNode } from "react";
import { toast } from "sonner";
import { authApi } from "@/components/auth/auth-api";
import { LogoMark } from "@/components/logo";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { CopilotAvatar } from "@/components/ui/copilot-avatar";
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
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { CopilotDock } from "@/components/copilot/copilot-dock";
import { demoActions, useDemoState, type DemoScenario } from "@/lib/demo/store";
import { spring } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { CommandMenu } from "./command-menu";
import { CreateProjectDialog } from "./create-project-dialog";
import { isActive, nav, NAVIGATION, type NavItem } from "./shell-navigation";
import { ShellProvider, useShell } from "./shell-context";

type Workspace = { id: string; name: string };
type AccountInfo = { name: string; workspace?: Workspace; spaces: Workspace[] };
const Account = createContext<AccountInfo | null>(null);

/* ── Theme ─────────────────────────────────────────────────────────────────────────────── */

/** Theme switch with a cross-fade view transition where supported (reduced motion: instant). */
function useThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  return () => {
    const next = resolvedTheme === "dark" ? "light" : "dark";
    // Switch at once (menus and tests read the class immediately); next-themes persists the choice.
    document.documentElement.classList.remove("light", "dark");
    document.documentElement.classList.add(next);
    setTheme(next);
  };
}

/* ── Sidebar ───────────────────────────────────────────────────────────────────────────── */

function NavLink({ item, active, collapsed, onNavigate, pillId }: { item: NavItem; active: boolean; collapsed?: boolean; onNavigate?: () => void; pillId?: string }) {
  const pathname = usePathname();
  const reduce = useReducedMotion();
  const Icon = item.icon;
  const link = (
    <Link
      href={item.href}
      aria-current={active ? (pathname === item.href ? "page" : "location") : undefined}
      aria-label={collapsed ? item.label : undefined}
      onClick={onNavigate}
      className={cn(
        "sidebar-item row relative isolate flex h-9 items-center gap-2.5 rounded-xl px-2.5 text-[13.5px] outline-none focus-visible:ring-2 focus-visible:ring-ring",
        active ? "font-semibold text-foreground" : "font-medium text-foreground/85 hover:bg-hover hover:text-foreground",
      )}
    >
      {active && pillId && <motion.span layoutId={pillId} transition={reduce ? { duration: 0 } : spring} className="raised absolute inset-0 -z-10 rounded-xl" />}
      {active && !pillId && <span className="raised absolute inset-0 -z-10 rounded-xl" />}
      <Icon className={cn("size-[18px] shrink-0", active ? "text-primary" : "text-muted-foreground")} strokeWidth={active ? 2 : 1.75} aria-hidden="true" />
      <span className="sidebar-label truncate">{item.label}</span>
    </Link>
  );
  if (!collapsed) return link;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right">{item.label}</TooltipContent>
    </Tooltip>
  );
}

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
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={`Supplier Intelligence — ${label}`} className={cn("press workspace-trigger flex h-12 w-full items-center gap-2.5 rounded-2xl px-1.5 text-start outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring", collapsed && "justify-center px-0")}>
          <LogoMark className="size-8 shrink-0" />
          <span className="sidebar-label min-w-0 flex-1">
            <span className="block truncate text-[13.5px] font-semibold tracking-[-0.02em]">Supplier Intelligence</span>
            <span className="block truncate text-xs text-muted-foreground">{label}</span>
          </span>
          <ChevronsUpDown className="sidebar-label size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-64">
        <DropdownMenuLabel>Pracovní prostor</DropdownMenuLabel>
        <DropdownMenuItem asChild><Link href="/dashboard"><LogoMark className="size-5" />{label}</Link></DropdownMenuItem>
        {account?.spaces.filter((space) => space.id !== account.workspace?.id).map((space) => (
          <DropdownMenuItem key={space.id} onSelect={() => void switchWorkspace(space.id)}>{space.name}</DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild><Link href="/settings"><Settings aria-hidden="true" />Nastavení prostoru</Link></DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SidebarNavigation({ projectNames, collapsed = false, onNavigate, pillId }: { projectNames: Record<string, string>; collapsed?: boolean; onNavigate?: () => void; pillId?: string }) {
  const pathname = usePathname();
  const { drafts, scenario } = useDemoState();
  const reduce = useReducedMotion();
  const [expanded, setExpanded] = useState(true);
  const [creating, setCreating] = useState(false);
  const projectsId = useId();
  const projects = scenario === "normal" ? Object.entries({ ...Object.fromEntries(drafts.map((draft) => [draft.id, draft.name])), ...projectNames }) : [];
  const current = pathname.match(/^\/projects\/([^/]+)/)?.[1];
  // Keep the list order stable on navigation; the open project takes the last slot when it is not among the first three.
  const visibleProjects = projects.slice(0, 3);
  const currentProject = projects.find(([id]) => id === current);
  if (currentProject && !visibleProjects.includes(currentProject)) visibleProjects[2] = currentProject;
  const link = (href: NavItem["href"], active = isActive(pathname, href)) => <NavLink item={nav(href)} active={active} collapsed={collapsed} onNavigate={onNavigate} pillId={pillId} />;
  const open = expanded && !collapsed && visibleProjects.length > 0;
  // The selection pill sits on the open project row, not on its parent as well.
  const projectShown = open && Boolean(currentProject);
  return (
    <nav aria-label="Hlavní navigace" className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-x-hidden overflow-y-auto overscroll-contain [scrollbar-width:none]">
      {link("/dashboard")}
      <div className="group/projects relative">
        {link("/projects", isActive(pathname, "/projects") && !projectShown)}
        {!collapsed && (
          <div className="sidebar-label absolute end-1 top-1 flex items-center gap-0.5 transition-opacity duration-(--dur-hover) pointer-fine:opacity-0 pointer-fine:group-hover/projects:opacity-100 pointer-fine:group-focus-within/projects:opacity-100">
            <Tooltip>
              <TooltipTrigger asChild>
                <button type="button" className="press grid size-7 place-items-center rounded-lg text-muted-foreground outline-none hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring" aria-label="Přidat projekt" onClick={() => setCreating(true)}>
                  <Plus className="size-3.5" aria-hidden="true" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">Nové porovnání</TooltipContent>
            </Tooltip>
            {visibleProjects.length > 0 && (
              <button type="button" className="press grid size-7 place-items-center rounded-lg text-muted-foreground outline-none hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring" aria-label={expanded ? "Skrýt projekty" : "Zobrazit projekty"} aria-expanded={expanded} aria-controls={projectsId} onClick={() => setExpanded((value) => !value)}>
                <ChevronDown className={cn("size-3.5 transition-transform duration-(--dur-hover)", !expanded && "-rotate-90")} aria-hidden="true" />
              </button>
            )}
          </div>
        )}
      </div>
      <div id={projectsId} className="sidebar-projects grid transition-[grid-template-rows,opacity] duration-(--dur-panel) ease-(--ease-drawer) data-[open=false]:grid-rows-[0fr] data-[open=false]:opacity-0 data-[open=true]:grid-rows-[1fr] motion-reduce:transition-none" data-open={open} inert={!open}>
        <div className="min-h-0 overflow-hidden">
          <ul className="ms-[21px] border-s border-border py-0.5 ps-2">
            {visibleProjects.map(([id, name]) => (
              <li key={id}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Link href={`/projects/${id}`} onClick={onNavigate} aria-current={id === current ? "page" : undefined} className="project-branch row relative isolate flex h-8 items-center rounded-lg px-2 text-[13px] text-muted-foreground outline-none hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:font-semibold aria-[current=page]:text-foreground aria-[current=page]:hover:bg-transparent">
                      {id === current && (pillId ? <motion.span layoutId={pillId} transition={reduce ? { duration: 0 } : spring} className="raised absolute inset-0 -z-10 rounded-lg" /> : <span className="raised absolute inset-0 -z-10 rounded-lg" />)}
                      <span className="truncate">{name}</span>
                    </Link>
                  </TooltipTrigger>
                  <TooltipContent side="right" className="max-w-72">{name}</TooltipContent>
                </Tooltip>
              </li>
            ))}
          </ul>
        </div>
      </div>
      {link("/procurement")}
      {link("/copilot")}
      {collapsed ? <div className="mx-auto my-2 h-px w-5 shrink-0 bg-border" aria-hidden="true" /> : <div className="px-2.5 pt-4 pb-1 text-xs font-medium text-muted-foreground">Záznamy</div>}
      {link("/documents")}
      {link("/suppliers")}
      <CreateProjectDialog open={creating} onOpenChange={setCreating} />
    </nav>
  );
}

function Sidebar({ collapsed, onToggle, projectNames }: { collapsed: boolean; onToggle: () => void; projectNames: Record<string, string> }) {
  const pathname = usePathname();
  return (
    <aside id="desktop-sidebar" aria-label="Postranní panel" data-collapsed={collapsed} className="app-sidebar glass-thick relative z-40 my-2.5 ms-2.5 hidden shrink-0 flex-col gap-3 rounded-[22px] p-2.5 lg:flex">
      <WorkspaceHeader collapsed={collapsed} />
      <SidebarNavigation projectNames={projectNames} collapsed={collapsed} pillId="sidebar-pill" />
      <div className="flex flex-col gap-1.5">
        <NavLink item={nav("/settings")} active={isActive(pathname, "/settings")} collapsed={collapsed} pillId="sidebar-pill" />
        <div className={cn("flex items-center gap-1", collapsed && "flex-col gap-1.5")}>
          <ProfileMenu panel collapsed={collapsed} />
          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" onClick={onToggle} aria-expanded={!collapsed} aria-controls="desktop-sidebar" aria-label={collapsed ? "Rozbalit postranní panel" : "Sbalit postranní panel"} aria-keyshortcuts="Meta+b Control+b"
                className="press grid size-10 shrink-0 place-items-center rounded-xl text-muted-foreground outline-none hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                {collapsed ? <PanelLeftOpen className="size-[18px]" aria-hidden="true" /> : <PanelLeftClose className="size-[18px]" aria-hidden="true" />}
              </button>
            </TooltipTrigger>
            <TooltipContent side="right">{collapsed ? "Rozbalit panel" : "Sbalit panel"} · ⌘B</TooltipContent>
          </Tooltip>
        </div>
      </div>
    </aside>
  );
}

/* ── Topbar ────────────────────────────────────────────────────────────────────────────── */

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
      <ol className="flex min-w-0 items-center gap-1 text-[13px]">
        {crumbs.map((crumb, index) =>
          "href" in crumb && crumb.href ? (
            <li key={crumb.label} className="hidden shrink-0 items-center gap-1 sm:flex">
              <Link href={crumb.href} className="rounded-md px-1 text-muted-foreground outline-none transition-colors duration-(--dur-hover) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">{crumb.label}</Link>
              <ChevronRight className="size-3.5 text-muted-foreground/70" aria-hidden="true" />
            </li>
          ) : (
            <li key={index} aria-current="page" title={crumb.label} className="min-w-0 truncate px-1 font-semibold">{crumb.label}</li>
          ),
        )}
      </ol>
    </nav>
  );
}

function CopilotToggle() {
  const { copilotOpen, toggleCopilot } = useShell();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" onClick={toggleCopilot} aria-pressed={copilotOpen} aria-controls="copilot-dock" aria-keyshortcuts="Meta+j Control+j"
          className={cn("press flex h-9 shrink-0 items-center gap-2 rounded-full pe-3.5 ps-1.5 text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:pe-1.5", copilotOpen ? "bg-foreground text-background" : "solid hover:bg-hover")}>
          <CopilotAvatar size={26} state={copilotOpen ? "working" : "default"} interactive={false} />
          <span className="max-sm:sr-only">Copilot</span>
        </button>
      </TooltipTrigger>
      <TooltipContent>{copilotOpen ? "Skrýt Copilota" : "Zeptat se Copilota"} · ⌘J</TooltipContent>
    </Tooltip>
  );
}

function DemoIndicator() {
  const account = useContext(Account);
  if (account) return null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full bg-hover px-2.5 text-xs font-medium text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:hidden">
          <FlaskConical className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          Ukázkový prostor
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-64 text-balance">Ukázková data se ukládají v tomto prohlížeči. Vlastní nahrané soubory se ukládají na serveru.</TooltipContent>
    </Tooltip>
  );
}

/* ── Profile ───────────────────────────────────────────────────────────────────────────── */

const SCENARIOS: { value: DemoScenario; label: string }[] = [
  { value: "normal", label: "Běžná data" },
  { value: "empty", label: "Prázdný prostor" },
  { value: "loading", label: "Načítání" },
  { value: "error", label: "Chyba načtení" },
];

function useIdentity() {
  const account = useContext(Account);
  const name = account?.name || "Jana Nováková";
  const subtitle = account ? (account.workspace?.name ?? "Supplier Intelligence") : "Ukázkový účet";
  const initials = name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  return { account, name, subtitle, initials };
}

function Initials({ initials, className }: { initials: string; className?: string }) {
  return <span className={cn("grid size-8 shrink-0 place-items-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground shadow-[inset_0_1px_0_#ffffff40]", className)}>{initials}</span>;
}

function ProfileMenu({ panel = false, collapsed = false }: { panel?: boolean; collapsed?: boolean }) {
  const { scenario } = useDemoState();
  const { account, name, subtitle, initials } = useIdentity();
  const toggleTheme = useThemeToggle();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={`Uživatelská nabídka: ${name}`}
          className={cn("press outline-none focus-visible:ring-2 focus-visible:ring-ring", panel ? "sidebar-account flex h-12 w-full min-w-0 flex-1 items-center gap-2.5 rounded-2xl px-1.5 text-start hover:bg-hover" : "grid size-9 shrink-0 place-items-center rounded-full")}>
          <Initials initials={initials} />
          {panel && <span className="sidebar-label min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold">{name}</span><span className="block truncate text-xs text-muted-foreground">{subtitle}</span></span>}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={collapsed ? "start" : "end"} side={panel ? (collapsed ? "right" : "top") : "bottom"} sideOffset={8} className="w-64">
        <DropdownMenuLabel className="font-normal">
          <span className="block text-sm font-semibold text-foreground">{name}</span>
          <span className="block text-xs text-muted-foreground">{account ? subtitle : "Ukázkový účet, data jsou smyšlená"}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild><Link href="/settings"><Settings aria-hidden="true" />Nastavení</Link></DropdownMenuItem>
        <DropdownMenuItem onSelect={toggleTheme}>
          <Sun className="hidden dark:block" aria-hidden="true" /><Moon className="dark:hidden" aria-hidden="true" />Přepnout světlý / tmavý vzhled
        </DropdownMenuItem>
        {!account && (
          <>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger><FlaskConical aria-hidden="true" className="size-4 text-muted-foreground" />Ukázkový stav</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuRadioGroup value={scenario} onValueChange={(value) => demoActions.setScenario(value as DemoScenario)}>
                  {SCENARIOS.map((item) => <DropdownMenuRadioItem key={item.value} value={item.value}>{item.label}</DropdownMenuRadioItem>)}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuItem onSelect={() => { demoActions.reset(); toast("Ukázková data obnovena"); }}><RotateCcw aria-hidden="true" />Obnovit ukázková data</DropdownMenuItem>
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href={account ? "/settings#account-heading" : "/"}>
            {account ? <UserRound aria-hidden="true" /> : <LogOut aria-hidden="true" />}
            {account ? "Správa účtu" : "Ukončit demo"}
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/* ── Mobile: floating tab bar + "Více" sheet ───────────────────────────────────────────── */

const TABS = ["/dashboard", "/projects", "/procurement", "/documents"] as const;

function MobileTabBar({ projectNames }: { projectNames: Record<string, string> }) {
  const pathname = usePathname();
  const reduce = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [lastPathname, setLastPathname] = useState(pathname);
  const { name, subtitle, initials } = useIdentity();
  const toggleTheme = useThemeToggle();
  if (lastPathname !== pathname) {
    setLastPathname(pathname);
    setOpen(false);
  }
  const inTabs = TABS.some((href) => isActive(pathname, href));
  return (
    <>
      <nav aria-label="Hlavní navigace" className="mobile-tabbar glass fixed inset-x-3 bottom-chrome z-40 mx-auto flex h-16 max-w-md items-stretch gap-0.5 rounded-[26px] p-1.5 lg:hidden">
        {TABS.map((href) => {
          const item = nav(href);
          const active = isActive(pathname, href);
          return (
            <Link key={href} href={href} aria-current={active ? "page" : undefined}
              className={cn("press relative isolate flex flex-1 flex-col items-center justify-center gap-0.5 rounded-[20px] text-[11px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring", active ? "text-foreground" : "text-muted-foreground")}>
              {active && <motion.span layoutId="tab-pill" transition={reduce ? { duration: 0 } : spring} className="raised absolute inset-0 -z-10 rounded-[20px]" />}
              <item.icon className={cn("size-5", active && "text-primary")} strokeWidth={active ? 2 : 1.75} aria-hidden="true" />
              {item.label}
            </Link>
          );
        })}
        <button type="button" aria-label="Otevřít navigaci" aria-expanded={open} onClick={() => setOpen(true)}
          className={cn("press relative isolate flex flex-1 flex-col items-center justify-center gap-0.5 rounded-[20px] text-[11px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring", !inTabs ? "text-foreground" : "text-muted-foreground")}>
          {!inTabs && <motion.span layoutId="tab-pill" transition={reduce ? { duration: 0 } : spring} className="raised absolute inset-0 -z-10 rounded-[20px]" />}
          <MoreHorizontal className={cn("size-5", !inTabs && "text-primary")} aria-hidden="true" />
          Více
        </button>
      </nav>
      <BottomSheet open={open} onOpenChange={setOpen} label="Navigace" description="Všechny části aplikace">
        <div className="flex flex-col gap-1 px-3 pb-2">
          <SidebarNavigation projectNames={projectNames} onNavigate={() => setOpen(false)} />
          <NavLink item={nav("/settings")} active={isActive(pathname, "/settings")} onNavigate={() => setOpen(false)} />
          <div className="mt-2 flex items-center gap-3 rounded-2xl bg-hover/70 p-2.5">
            <Initials initials={initials} />
            <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{name}</span><span className="block truncate text-xs text-muted-foreground">{subtitle}</span></span>
            <button type="button" onClick={toggleTheme} aria-label="Přepnout světlý / tmavý vzhled" className="press solid grid size-10 place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <Sun className="hidden size-4 dark:block" aria-hidden="true" /><Moon className="size-4 dark:hidden" aria-hidden="true" />
            </button>
          </div>
        </div>
      </BottomSheet>
    </>
  );
}

/* ── Sidebar preference ────────────────────────────────────────────────────────────────── */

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
function setSidebar(collapsed: boolean) {
  sidebarCollapsed = collapsed;
  try { localStorage.setItem("supplier-intelligence.sidebar", String(collapsed)); } catch { sidebarStorageAvailable = false; }
  window.dispatchEvent(new Event("sidebar-preference"));
}

/* ── Shell ─────────────────────────────────────────────────────────────────────────────── */

export function AppShell({ projectNames, account = null, children }: { projectNames: Record<string, string>; account?: AccountInfo | null; children: ReactNode }) {
  const collapsed = useSyncExternalStore(subscribeSidebar, getSidebarSnapshot, () => false);
  return (
    <Account.Provider value={account}>
      <Suspense>
        <ShellProvider>
          <SidebarShortcut collapsed={collapsed} />
          <div aria-hidden className="mesh-app fixed inset-0 -z-10" />
          <div id="app-shell" className="shell-scope flex h-dvh overflow-hidden">
            <a href="#main" className="fixed start-3 top-3 z-50 -translate-y-20 rounded-full bg-foreground px-4 py-2 text-sm text-background focus-visible:translate-y-0">Přejít na obsah</a>
            <Sidebar collapsed={collapsed} onToggle={() => setSidebar(!collapsed)} projectNames={projectNames} />
            <div id="shell-content" className="relative min-w-0 flex-1">
              <header className="app-topbar glass scroll-lift absolute inset-x-2.5 top-chrome z-30 flex h-[52px] items-center gap-2 rounded-full ps-2 pe-1.5 lg:ps-4">
                <Link href="/dashboard" aria-label="Supplier Intelligence — přehled" className="shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden"><LogoMark className="size-9" /></Link>
                <Breadcrumbs projectNames={projectNames} />
                <DemoIndicator />
                <CommandMenu projectNames={projectNames} />
                <CopilotToggle />
                <div className="lg:hidden"><ProfileMenu /></div>
              </header>
              <main id="main" tabIndex={-1} className="main-scroller absolute inset-0 overflow-y-auto overscroll-contain pt-[calc(72px+var(--safe-t))] pb-[calc(96px+var(--safe-b))] outline-none lg:pb-8">
                {children}
              </main>
            </div>
            <CopilotDock />
            <MobileTabBar projectNames={projectNames} />
          </div>
        </ShellProvider>
      </Suspense>
    </Account.Provider>
  );
}

/** ⌘B / Ctrl+B collapses the sidebar, as in Linear. */
function SidebarShortcut({ collapsed }: { collapsed: boolean }) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== "b" || event.isComposing) return;
      if ((event.target as HTMLElement | null)?.closest("input, textarea, [contenteditable=true]")) return;
      event.preventDefault();
      setSidebar(!collapsed);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [collapsed]);
  return null;
}
