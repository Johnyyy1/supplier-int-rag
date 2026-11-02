import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { Wordmark } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { ProcessRail } from "./process-rail";
import { TrustStates } from "./trust-states";
import { ConsolidationVisual, NormalizationVisual, ProvenanceVisual } from "./value-visuals";

// Non-breaking spaces keep Czech one-letter prepositions off the end of a line.
const FOOTER_LINKS = [
  { href: "#produkt", label: "Produkt" },
  { href: "#jak-to-funguje", label: "Jak to funguje" },
  { href: "/dashboard", label: "Vyzkoušet demo" },
  { href: "/sign-in", label: "Přihlásit se" },
];

export function ValueProposition() {
  return (
    <section id="produkt" className="si-l-section si-l-value" aria-labelledby="value-title">
      <div className="si-l-wrap">
        <div className="si-l-intro">
          <div>
            <p className="si-l-eyebrow">Proč Supplier Intelligence</p>
            <h2 id="value-title" className="si-l-h2">Z&nbsp;nabídek k&nbsp;rozhodnutí.<br /><span>Bez zbytečné práce.</span></h2>
          </div>
          <p className="si-l-lede">Každý dodavatel používá jiný formát, názvy a&nbsp;jednotky. Supplier Intelligence je sjednotí do&nbsp;přehledu, ve&nbsp;kterém se dá skutečně rozhodovat.</p>
        </div>
        <ul className="si-l-advantages">
          <li>
            <ConsolidationVisual />
            <h3 className="si-l-h3">Méně ruční práce</h3>
            <p className="si-l-body">Z&nbsp;PDF a&nbsp;Excelů vznikne strukturovaný přehled bez zdlouhavého přepisování.</p>
          </li>
          <li>
            <NormalizationVisual />
            <h3 className="si-l-h3">Srovnatelné nabídky</h3>
            <p className="si-l-body">Ceny, jednotky a&nbsp;obchodní podmínky na&nbsp;jednom místě.</p>
          </li>
          <li>
            <ProvenanceVisual />
            <h3 className="si-l-h3">Dohledatelné výsledky</h3>
            <p className="si-l-body">U&nbsp;důležitých údajů vždy víte, odkud pocházejí.</p>
          </li>
        </ul>
      </div>
    </section>
  );
}

export function Principles() {
  return (
    <section className="si-l-trustSection" aria-labelledby="principles-title">
      <div className="si-l-wrap">
        <div className="si-l-trust">
          <div className="si-l-trustCopy">
            <h2 id="principles-title" className="si-l-trustTitle">Navrženo pro rozhodnutí, kterým můžete věřit.</h2>
            <p>Přesnost má přednost před automatizací. Co nelze doložit, nevydáváme za&nbsp;jisté a&nbsp;poslední slovo máte vy.</p>
          </div>
          <TrustStates />
        </div>
      </div>
    </section>
  );
}

export function HowItWorks() {
  return (
    <section id="jak-to-funguje" className="si-l-section si-l-how" aria-labelledby="how-title">
      <div className="si-l-wrap">
        <h2 id="how-title" className="si-l-h2">Od&nbsp;nabídky k&nbsp;přehledu.</h2>
        <ProcessRail />
        <p className="si-l-note">Postup si vyzkoušíte na&nbsp;ukázkových datech. Zpracování vlastních dokumentů připravujeme.</p>
      </div>
    </section>
  );
}

export function ClosingCta() {
  return (
    <section className="si-l-cta" aria-labelledby="cta-title">
      <div className="si-l-wrap">
        <h2 id="cta-title" className="si-l-h2">Podívejte se na&nbsp;nákup<br />z&nbsp;jiné perspektivy.</h2>
        <p className="si-l-lede">Projděte si ukázkové porovnání dodavatelů a&nbsp;zjistěte, jak funguje dohledatelnost cen a&nbsp;produktových shod.</p>
        <Button asChild size="lg" className="si-hero-cta">
          <Link href="/dashboard">Vyzkoušet demo <ArrowRight aria-hidden="true" /></Link>
        </Button>
        <p className="si-l-ctaNote">Bez registrace. Ukázka na&nbsp;syntetických datech.</p>
      </div>
    </section>
  );
}

export function LandingFooter() {
  return (
    <footer className="si-l-footer">
      <div className="si-l-wrap si-l-footerRow">
        <div>
          <Link href="/" aria-label="Supplier Intelligence, úvodní stránka" className="si-l-footerBrand"><Wordmark /></Link>
          <p>Všechny firmy, ceny a&nbsp;dokumenty v&nbsp;ukázce jsou smyšlené.</p>
        </div>
        <nav aria-label="Patička">
          <ul>
            {FOOTER_LINKS.map((link) => (
              <li key={link.href}>
                {link.href.startsWith("#") ? <a href={link.href}>{link.label}</a> : <Link href={link.href}>{link.label}</Link>}
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </footer>
  );
}
