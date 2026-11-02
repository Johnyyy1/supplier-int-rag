"use client";

import {
  Building2,
  ChevronRight,
  FileText,
  FlaskConical,
  FolderKanban,
  LayoutDashboard,
  LogOut,
  Menu,
  RotateCcw,
  Search,
  Settings,
  type LucideIcon,
} from "lucide-react";
import Form from "next/form";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useState } from "react";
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
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { demoActions, useDemoState, type DemoScenario } from "@/lib/demo/store";
import { cn } from "@/lib/utils";

const NAVIGATION: { href: string; label: string; icon: LucideIcon }[] = [
  { href: "/dashboard", label: "Přehled", icon: LayoutDashboard },
  { href: "/projects", label: "Projekty", icon: FolderKanban },
  { href: "/suppliers", label: "Dodavatelé", icon: Building2 },
  { href: "/documents", label: "Dokumenty", icon: FileText },
  { href: "/settings", label: "Nastavení", icon: Settings },
];

function NavLink({
  item,
  active,
  compactOnLaptop,
  onNavigate,
}: {
  item: (typeof NAVIGATION)[number];
  active: boolean;
  compactOnLaptop?: boolean;
  onNavigate?: () => void;
}) {
  const Icon = item.icon;
  const link = (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      aria-label={compactOnLaptop ? item.label : undefined}
      onClick={onNavigate}
      className={cn(
        "flex h-10 items-center gap-2.5 rounded-lg px-2.5 text-sm transition-colors duration-150 md:h-8",
        active
          ? "bg-accent font-medium text-foreground"
          : "text-muted-foreground hover:bg-accent hover:text-foreground",
        compactOnLaptop && "justify-center px-0 xl:justify-start xl:px-2.5",
      )}
    >
      <Icon className="size-4 shrink-0" strokeWidth={active ? 2 : 1.75} aria-hidden="true" />
      <span className={cn(compactOnLaptop && "hidden xl:inline")}>{item.label}</span>
    </Link>
  );
  if (!compactOnLaptop) return link;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right" className="xl:hidden">
        {item.label}
      </TooltipContent>
    </Tooltip>
  );
}

function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

function SidebarNavigation() {
  const pathname = usePathname();
  return (
    <>
      {NAVIGATION.map((item) => (
        <NavLink key={item.href} item={item} active={isActive(pathname, item.href)} compactOnLaptop />
      ))}
    </>
  );
}

function Sidebar() {
  return (
    <aside className="hidden w-14 shrink-0 flex-col border-e bg-sidebar md:flex xl:w-48">
      <Link
        href="/"
        aria-label="Supplier Intelligence, zpět na úvodní stránku"
        className="flex h-13 shrink-0 items-center justify-center border-b px-3 xl:justify-start"
      >
        <LogoMark className="xl:hidden" />
        <Wordmark className="hidden text-sm xl:inline-flex" />
      </Link>
      <nav aria-label="Hlavní navigace" className="flex flex-col gap-0.5 p-2">
        <Suspense>
          <SidebarNavigation />
        </Suspense>
      </nav>
    </aside>
  );
}

function MobileNavigation() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="ghost" size="icon" className="-ms-1 size-10 md:hidden" aria-label="Otevřít navigaci">
          <Menu className="size-5" strokeWidth={1.75} aria-hidden="true" />
        </Button>
      </SheetTrigger>
      <SheetContent side="left" className="w-72 gap-0 p-0">
        <SheetTitle className="flex h-13 items-center border-b px-4 text-sm font-medium">
          <Wordmark />
        </SheetTitle>
        <SheetDescription className="sr-only">Hlavní navigace aplikace</SheetDescription>
        <nav aria-label="Hlavní navigace" className="flex flex-col gap-0.5 p-2">
          {NAVIGATION.map((item) => (
            <NavLink
              key={item.href}
              item={item}
              active={isActive(pathname, item.href)}
              onNavigate={() => setOpen(false)}
            />
          ))}
        </nav>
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
          className="relative grid size-8 shrink-0 place-items-center rounded-full bg-ink text-[0.6875rem] font-medium text-ink-foreground transition-[scale] duration-150 before:absolute before:-inset-1 before:content-[''] enabled:active:scale-[0.96] motion-reduce:enabled:active:scale-100"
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

function TopSearch() {
  // The comparison workspace has its own table search; a second box there would compete with it.
  if (/^\/projects\/.+/.test(usePathname())) return null;
  return (
    <Form action="/projects" role="search" className="relative hidden w-56 lg:block">
      <Search
        className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <Input
        name="q"
        type="search"
        aria-label="Hledat v projektech"
        placeholder="Hledat v projektech…"
        className="h-8 ps-8 text-sm"
      />
    </Form>
  );
}

export function AppShell({
  projectNames,
  children,
}: {
  projectNames: Record<string, string>;
  children: React.ReactNode;
}) {
  return (
    <div id="app-shell" className="flex h-dvh bg-background">
      <a
        href="#main"
        className="fixed start-3 top-3 z-50 -translate-y-16 rounded-md bg-ink px-3 py-2 text-sm text-ink-foreground focus-visible:translate-y-0"
      >
        Přejít na obsah
      </a>
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-13 shrink-0 items-center gap-3 border-b bg-card px-3 md:px-4">
          {/* Each pathname reader gets its own boundary so the shell itself stays static (Next 16). */}
          <Suspense>
            <MobileNavigation />
          </Suspense>
          <Suspense fallback={<div className="min-w-0 flex-1" />}>
            <Breadcrumbs projectNames={projectNames} />
          </Suspense>
          <Suspense>
            <TopSearch />
          </Suspense>
          <DemoIndicator />
          <ProfileMenu />
        </header>
        <main id="main" tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto outline-none">
          {children}
        </main>
      </div>
    </div>
  );
}
