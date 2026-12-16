import type { Metadata, Viewport } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import { Providers } from "@/components/providers";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Supplier Intelligence — porovnání nabídek dodavatelů", template: "%s · Supplier Intelligence" },
  description:
    "Převeďte nabídky dodavatelů v PDF, XLSX a CSV na srovnatelné jednotkové ceny. Ke každé hodnotě uvidíte její zdroj.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Exposes env(safe-area-inset-*) for the floating mobile tab bar.
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f3f4f7" },
    { media: "(prefers-color-scheme: dark)", color: "#0c0d11" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="cs" data-scroll-behavior="smooth" suppressHydrationWarning className={`${GeistSans.variable} ${GeistMono.variable} h-full antialiased`}>
      <body className="min-h-full">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
