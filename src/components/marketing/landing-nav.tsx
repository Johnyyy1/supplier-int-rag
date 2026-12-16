"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { Wordmark } from "@/components/logo";
import { Button } from "@/components/ui/button";

const SECTIONS = [
  { id: "prehled", label: "Přehled" },
  { id: "produkt", label: "Produkt" },
  { id: "jak-to-funguje", label: "Jak to funguje" },
];

export function LandingNav() {
  const [active, setActive] = useState("prehled");
  const nav = useRef<HTMLElement>(null);
  const bubble = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const sections = SECTIONS.map(({ id }) => document.getElementById(id));
    let current = 0;
    let frame = 0;
    const update = () => {
      frame = 0;
      const line = Math.max(150, innerHeight * .28);
      let next = current;
      // A 24px dead band prevents boundary flicker when scroll direction changes.
      while (next < sections.length - 1 && sections[next + 1]!.getBoundingClientRect().top < line - 12) next++;
      while (next > 0 && sections[next]!.getBoundingClientRect().top > line + 12) next--;
      current = next;
      setActive(SECTIONS[next].id);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    schedule();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, []);

  useLayoutEffect(() => {
    const measure = () => {
      const link = nav.current?.querySelector<HTMLElement>(`[href="#${active}"]`);
      if (!link || !bubble.current) return;
      bubble.current.style.transform = `translateX(${link.offsetLeft}px) scaleX(${link.offsetWidth / 100})`;
      nav.current!.setAttribute("data-ready", "");
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (nav.current) observer.observe(nav.current);
    return () => observer.disconnect();
  }, [active]);

  return (
    <header className="si-hero-navbar">
      <div className="si-hero-navInner">
        <Link href="/" aria-label="Supplier Intelligence, úvodní stránka" className="si-hero-brand"><Wordmark /></Link>
        <nav ref={nav} aria-label="Hlavní navigace" className="si-hero-navPill">
          <span ref={bubble} className="si-hero-navBubble" aria-hidden="true" />
          {SECTIONS.map(({ id, label }) => (
            <a key={id} href={`#${id}`} aria-current={active === id ? "location" : undefined}>{label}</a>
          ))}
        </nav>
        <div className="si-hero-navActions">
          <a href="https://github.com/Johnyyy1/supplier-int-rag" target="_blank" rel="noopener noreferrer" aria-label="Zdrojový kód na GitHubu" className="si-hero-github">
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="currentColor"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>
            <span>GitHub</span>
          </a>
          <Link href="/sign-in" className="si-hero-signIn">Přihlásit se</Link>
          <Button asChild className="si-hero-cta"><Link href="/dashboard">Vyzkoušet demo</Link></Button>
        </div>
      </div>
    </header>
  );
}
