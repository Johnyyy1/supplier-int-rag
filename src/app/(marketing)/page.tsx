import { ArrowRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Instrument_Sans } from "next/font/google";
import { notFound } from "next/navigation";
import { ComparisonPreview } from "@/components/marketing/comparison-preview";
import { LandingNav } from "@/components/marketing/landing-nav";
import { HeroArtwork } from "@/components/marketing/hero-artwork";
import { ChaosToClarity } from "@/components/marketing/chaos-to-clarity";
import { ClosingCta, LandingFooter } from "@/components/marketing/closing";
import { Decisions } from "@/components/marketing/decisions";
import { EvidenceSection } from "@/components/marketing/evidence-section";
import { WalkthroughSection } from "@/components/marketing/walkthrough-panels";
import { Button } from "@/components/ui/button";
import { repository } from "@/lib/repository";
import "@/components/marketing/hero.css";
import "@/components/marketing/landing.css";

export const metadata: Metadata = {
  title: { absolute: "Supplier Intelligence — každá nabídka v jedné tabulce, každá cena se zdrojem" },
};

const displayFont = Instrument_Sans({ variable: "--font-display", subsets: ["latin", "latin-ext"], display: "swap" });

const DEMO_PROJECT = "nakup-listopad-2026";

export default async function LandingPage() {
  const workspace = await repository.getWorkspace(DEMO_PROJECT);
  if (!workspace) notFound();

  return (
    <div className="relative isolate flex min-h-dvh flex-col">
      <div className="si-l-horizon" aria-hidden="true" />
      <a
        href="#obsah"
        className="fixed start-3 top-3 z-50 -translate-y-16 rounded-md bg-ink px-3 py-2 text-sm text-ink-foreground focus-visible:translate-y-0"
      >
        Přejít na obsah
      </a>
      <LandingNav />

      <main id="obsah" className="flex-1">
        <section id="prehled" className="si-hero-hero" aria-labelledby="hero-title">
          <HeroArtwork />
          <div className="si-hero-heroInner">
            <div className="si-hero-heroCopy">
              <h1 id="hero-title" className={`${displayFont.variable} si-hero-headline`}>Nabídky v souvislostech.<br /><span>Nákup s jistotou.</span></h1>
              <p className="si-hero-description">Z PDF a Excelů do jednoho srovnání. Ceny na stejné jednotce, rozdíly v podmínkách a zdroj každého čísla.</p>
              <div className="si-hero-actions">
                <Button asChild size="lg" className="si-hero-cta">
                  <Link href="/dashboard">Vyzkoušet demo <ArrowRight aria-hidden="true" /></Link>
                </Button>
                <Button asChild variant="ghost" size="lg" className="si-hero-secondary">
                  <a href="#hero-preview">Prohlédnout ukázku <ArrowRight aria-hidden="true" /></a>
                </Button>
              </div>
              <p className="si-hero-demoNote">Bez registrace <span aria-hidden="true">·</span> Ukázka na syntetických datech</p>
            </div>
            <div id="hero-preview" className="si-hero-previewStage">
              <ComparisonPreview workspace={workspace} />
            </div>
          </div>
        </section>

        <div className={`${displayFont.variable} si-l`}>
          <ChaosToClarity workspace={workspace} />
          <WalkthroughSection workspace={workspace} />
          <EvidenceSection workspace={workspace} />
          <Decisions workspace={workspace} />
          <ClosingCta workspace={workspace} />
        </div>
      </main>

      <div className="si-l">
        <LandingFooter />
      </div>
    </div>
  );
}
