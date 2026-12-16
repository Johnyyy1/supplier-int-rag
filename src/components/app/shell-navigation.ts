import { ShoppingBasket, Building2, FileText, FolderKanban, LayoutDashboard, MessagesSquare, Settings } from "lucide-react";

export const NAVIGATION = [
  { href: "/dashboard", label: "Přehled", icon: LayoutDashboard },
  { href: "/projects", label: "Projekty", icon: FolderKanban },
  { href: "/suppliers", label: "Dodavatelé", icon: Building2 },
  { href: "/documents", label: "Dokumenty", icon: FileText },
  { href: "/settings", label: "Nastavení", icon: Settings },
  { href: "/copilot", label: "Copilot", icon: MessagesSquare },
  { href: "/procurement", label: "Nákup", icon: ShoppingBasket },
];
