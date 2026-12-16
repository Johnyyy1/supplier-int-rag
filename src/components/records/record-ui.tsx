"use client";
import Link from "next/link";
import { Search, SearchX, MoreHorizontal, ArrowLeft, ArrowUpRight } from "lucide-react";
import type { ReactNode, ComponentProps } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { StateMessage } from "@/components/state-message";
import { Skeleton } from "@/components/ui/skeleton";
import { demoActions, useDemoState } from "@/lib/demo/store";

export const pageClass =
  "mx-auto w-full max-w-[1600px] space-y-6 px-4 pt-3 pb-6 md:px-6";
export function Header({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-[-0.02em] wrap-anywhere">
          {title}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">{description}</p>
      </div>
      {action}
    </header>
  );
}
/** Back link above a detail page title, as on the purchase request. */
export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="group inline-flex items-center gap-1 rounded-sm text-table text-muted-foreground transition-colors hover:text-foreground">
      <ArrowLeft className="size-3.5 transition-transform group-hover:-translate-x-0.5" aria-hidden="true" />
      {children}
    </Link>
  );
}
export function DemoNote() {
  return (
    <p className="text-xs leading-relaxed text-muted-foreground">
      Ukázkový prostor · smyšlené nabídky a zdrojová data. Vlastní záznamy se
      ukládají pouze v tomto prohlížeči; bez přihlášení a synchronizace.
    </p>
  );
}
export function SearchField({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
}) {
  return (
    <div className="relative min-w-0 basis-full sm:flex-1 sm:max-w-80">
      <Search
        aria-hidden
        className="pointer-events-none absolute top-3 left-3 size-4 text-muted-foreground"
      />
      <Input
        type="search"
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-10 pl-9"
      />
    </div>
  );
}
export function Filter({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label} className="h-10 max-w-full min-w-0">
        <SelectValue>
          {options.find((option) => option.value === value)?.label}
        </SelectValue>
      </SelectTrigger>
      <SelectContent position="popper">
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
export function Empty({
  query,
  reset,
  title = "Zatím tu nejsou žádné záznamy",
  children,
}: {
  query?: string;
  reset?: () => void;
  title?: string;
  children?: ReactNode;
}) {
  return (
    <StateMessage
      icon={SearchX}
      title={query ? `Žádné výsledky pro „${query}“` : title}
      description={
        reset
          ? "Zkuste jiný název nebo zrušte nastavené filtry."
          : "Přidejte první záznam a propojte jej se svými projekty."
      }
    >
      {reset ? (
        <Button variant="outline" onClick={reset}>
          Zrušit filtry
        </Button>
      ) : (
        children
      )}
    </StateMessage>
  );
}
export function RecordState({ children }: { children: ReactNode }) {
  const { scenario } = useDemoState();
  if (scenario === "loading")
    return (
      <div className={pageClass} role="status" aria-label="Načítám záznamy">
        <Skeleton className="h-14 w-64" />
        {[1, 2, 3, 4].map((n) => (
          <Skeleton key={n} className="h-16 w-full" />
        ))}
      </div>
    );
  if (scenario === "error")
    return (
      <div className={pageClass}>
        <StateMessage
          icon={SearchX}
          title="Záznamy se nepodařilo načíst"
          description="Ukázkový stav chyby. Obnovte zobrazení a zkuste to znovu."
        >
          <Button onClick={() => demoActions.setScenario("normal")}>
            Načíst znovu
          </Button>
        </StateMessage>
      </div>
    );
  return children;
}
export function Row({
  href,
  children,
  ...props
}: ComponentProps<"tr"> & { href: string }) {
  return (
    <tr
      {...props}
      className="group cursor-pointer border-b last:border-0 hover:bg-muted/50 focus-within:bg-muted/50"
      onClick={(e) => {
        if (
          !(e.target as HTMLElement).closest("a,button,[role=menuitem]") &&
          !window.getSelection()?.toString()
        )
          e.currentTarget.querySelector<HTMLAnchorElement>("a")?.click();
      }}
      data-href={href}
    >
      {children}
    </tr>
  );
}
export function RowMenu({
  href,
  label,
  children,
}: {
  href: string;
  label: string;
  children?: ReactNode;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="size-10"
          aria-label={`Akce: ${label}`}
        >
          <MoreHorizontal aria-hidden className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        <DropdownMenuItem asChild>
          <Link href={href}>
            <ArrowUpRight aria-hidden />
            Otevřít detail
          </Link>
        </DropdownMenuItem>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
