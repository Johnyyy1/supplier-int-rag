import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { Wordmark } from "@/components/logo";
import { Button } from "@/components/ui/button";
import type { ProjectWorkspace } from "@/lib/domain/types";
import { countOf, formatDate, formatQuantity, formatWholeCzk, ITEMS, SUPPLIERS } from "@/lib/format";

/** What the demo's own offers leave out, read from the fixtures rather than written by hand. */
function hiddenTerms(workspace: ProjectWorkspace) {
  const line = (id: string) => workspace.offerLines.find((item) => item.id === id);
  const need = (id: string) => workspace.requirements.find((item) => item.id === line(id)?.requirementId);
  const moq = "o-kabelmont-1-cyky-5x25";
  const price = line("o-kabelmont-1-jistic-b16")?.evidence.find((item) => item.fieldName === "Cena");
  const unit = line("o-voltana-1-cya-6");
  const instaro = workspace.offers.find((item) => item.supplierId === "instaro");
  const voltana = workspace.offers.find((item) => item.supplierId === "voltana");
  const required = need(moq);
  return [
    { label: "Minimální odběr", value: `${formatQuantity(line(moq)?.minimumOrderQuantity as number, required?.requiredUnit)} místo ${formatQuantity(required?.requiredQuantity as number, required?.requiredUnit)}`, source: "Kabelmont" },
    { label: "Cena", value: price?.originalValue, source: "Kabelmont" },
    { label: "Jednotka", value: `${formatWholeCzk(unit?.originalPrice as number)}/${unit?.originalUnit}, bez převodu na metry`, source: "Voltana" },
    { label: "Doprava", value: voltana?.shipping.status === "unknown" ? "neuvedena" : "uvedena", source: "Voltana" },
    { label: "Platnost", value: `skončila ${formatDate(instaro?.validUntil as string)}`, source: "Instaro" },
  ];
}

export function ClosingCta({ workspace }: { workspace: ProjectWorkspace }) {
  return (
    <section className="si-l-cta" aria-labelledby="cta-title">
      <div className="si-l-wrap si-l-ctaGrid">
        <div>
          <h2 id="cta-title" className="si-l-display">Podívejte se, co všechno může jedna nabídka skrývat.</h2>
          <p className="si-l-lede">
            Ukázkový nákup: {countOf(workspace.suppliers.length, SUPPLIERS)} a {countOf(workspace.requirements.length, ITEMS)}. Bez registrace.
          </p>
          <div className="si-l-ctaActions">
            <Button asChild size="lg" className="si-hero-cta">
              <Link href="/dashboard">Vyzkoušet demo <ArrowRight aria-hidden="true" /></Link>
            </Button>
            <Link href={`/projects/${workspace.project.id}`} className="si-l-textLink">Otevřít ukázkové porovnání</Link>
          </div>
          <p className="si-l-ctaNote">Demo běží na syntetických datech. Zpracování vlastních dokumentů připravujeme.</p>
        </div>
        <div className="si-l-ledger">
          <p className="si-l-ledgerTitle">Podmínky z ukázkových nabídek</p>
          <dl>
          {hiddenTerms(workspace).map((term) => (
            <div key={term.label}>
              <dt>{term.label}</dt>
              <dd className="tabular">{term.value}</dd>
              <dd className="si-l-ledgerSource">{term.source}</dd>
            </div>
          ))}
          </dl>
        </div>
      </div>
    </section>
  );
}

const FOOTER = [
  { title: "Stránka", links: [{ href: "#prehled", label: "Přehled" }, { href: "#produkt", label: "Produkt" }, { href: "#jak-to-funguje", label: "Jak to funguje" }, { href: "#dukazy", label: "Dohledatelnost" }] },
  { title: "Demo", links: [{ href: "/dashboard", label: "Vyzkoušet demo" }, { href: "/projects", label: "Ukázkové projekty" }, { href: "/sign-in", label: "Přihlásit se" }] },
];

export function LandingFooter() {
  return (
    <footer className="si-l-footer">
      <div className="si-l-wrap si-l-footerGrid">
        <div>
          <Link href="/" aria-label="Supplier Intelligence, úvodní stránka" className="si-l-footerBrand"><Wordmark /></Link>
          <p>Všechny firmy, ceny a dokumenty v ukázce jsou smyšlené.</p>
        </div>
        {FOOTER.map((group) => (
          <nav key={group.title} aria-label={group.title}>
            <p className="si-l-footerTitle">{group.title}</p>
            <ul>
              {group.links.map((link) => (
                <li key={link.href}>
                  {link.href.startsWith("#") ? <a href={link.href}>{link.label}</a> : <Link href={link.href}>{link.label}</Link>}
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
    </footer>
  );
}
