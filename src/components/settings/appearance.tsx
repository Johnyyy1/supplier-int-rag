"use client";

import { useTheme } from "next-themes";
import { useSyncExternalStore } from "react";
import { Segmented } from "@/components/ui/segmented";

const noop = () => () => {};

/** Theme preference; the shell's toggle and ⌘K switch the same stored value. */
export function Appearance() {
  const { theme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(noop, () => true, () => false);
  return (
    <section aria-labelledby="appearance-heading" className="card flex flex-wrap items-center justify-between gap-4 px-5 py-4">
      <div className="min-w-0">
        <h2 id="appearance-heading" className="text-[15px] font-semibold">Vzhled</h2>
        <p className="mt-0.5 text-table text-muted-foreground">Uloží se v tomto prohlížeči.</p>
      </div>
      <Segmented
        label="Vzhled aplikace"
        value={mounted ? (theme ?? "light") : "light"}
        onChange={setTheme}
        items={[{ value: "light", label: "Světlý" }, { value: "dark", label: "Tmavý" }, { value: "system", label: "Podle systému" }]}
      />
    </section>
  );
}
