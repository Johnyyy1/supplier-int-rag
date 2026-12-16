import { Building2, FileText, FolderKanban, LayoutDashboard, MessagesSquare, Settings, ShoppingBasket } from "lucide-react";

export const NAVIGATION = [
  { href: "/dashboard", label: "Přehled", icon: LayoutDashboard },
  { href: "/projects", label: "Projekty", icon: FolderKanban },
  { href: "/procurement", label: "Nákup", icon: ShoppingBasket },
  { href: "/documents", label: "Dokumenty", icon: FileText },
  { href: "/suppliers", label: "Dodavatelé", icon: Building2 },
  { href: "/copilot", label: "Copilot", icon: MessagesSquare },
  { href: "/settings", label: "Nastavení", icon: Settings },
] as const;

export type NavItem = (typeof NAVIGATION)[number];
export const nav = (href: NavItem["href"]) => NAVIGATION.find((item) => item.href === href)!;

export function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}
