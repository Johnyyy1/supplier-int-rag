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
          <Link href="/sign-in" className="si-hero-signIn">Přihlásit se</Link>
          <Button asChild className="si-hero-cta"><Link href="/dashboard">Vyzkoušet demo</Link></Button>
        </div>
      </div>
    </header>
  );
}
