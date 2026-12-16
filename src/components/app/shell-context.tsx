"use client";

import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

/** What the Copilot should look at: the ids the server re-authorizes when it opens a conversation. */
export type CopilotScope = { project?: string; request?: string; comparison?: string; document?: string };

type Shell = {
  copilotOpen: boolean;
  setCopilotOpen: (open: boolean) => void;
  toggleCopilot: () => void;
  scope: CopilotScope;
  setPageScope: (scope: CopilotScope | null) => void;
};

const ShellContext = createContext<Shell | null>(null);

export function useShell() {
  const shell = useContext(ShellContext);
  if (!shell) throw new Error("useShell must be used inside <ShellProvider>");
  return shell;
}

/** The route already says what the user is looking at; pages refine it (e.g. the selected comparison). */
function scopeFromPath(pathname: string): CopilotScope {
  const [, section, id] = pathname.split("/");
  if (!id || id === "new") return {};
  if (section === "projects") return { project: id };
  if (section === "procurement") return { request: id };
  if (section === "documents") return { document: id };
  return {};
}

export function ShellProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [page, setPage] = useState<{ pathname: string; scope: CopilotScope } | null>(null);
  const toggleCopilot = useCallback(() => setCopilotOpen((open) => !open), []);
  const setPageScope = useCallback((scope: CopilotScope | null) => setPage(scope ? { pathname, scope } : null), [pathname]);
  const scope = useMemo(() => (page?.pathname === pathname ? page.scope : scopeFromPath(pathname)), [page, pathname]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "j" && !event.isComposing) {
        event.preventDefault();
        toggleCopilot();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleCopilot]);

  const value = useMemo(() => ({ copilotOpen, setCopilotOpen, toggleCopilot, scope, setPageScope }), [copilotOpen, toggleCopilot, scope, setPageScope]);
  return <ShellContext.Provider value={value}>{children}</ShellContext.Provider>;
}

/** Pages call this to give the Copilot a more precise scope than the route alone. */
export function useCopilotScope(scope: CopilotScope | null) {
  const shell = useContext(ShellContext);
  const key = JSON.stringify(scope);
  const setPageScope = shell?.setPageScope;
  useEffect(() => {
    if (!setPageScope) return;
    setPageScope(key === "null" ? null : (JSON.parse(key) as CopilotScope));
    return () => setPageScope(null);
  }, [key, setPageScope]);
}
