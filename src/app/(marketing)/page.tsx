import { ArrowRight, CircleCheck, TriangleAlert } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Wordmark } from "@/components/logo";
import { ComparisonPreview } from "@/components/marketing/comparison-preview";
import { OfferFlow } from "@/components/marketing/offer-flow";
import { Button } from "@/components/ui/button";
import { buildComparison } from "@/lib/domain/comparison";
import { formatWholeCzk } from "@/lib/format";
import { repository } from "@/lib/repository";

export const metadata: Metadata = {
  title: { absolute: "Supplier Intelligence — každá nabídka v jedné tabulce, každá cena se zdrojem" },
};

const DEMO_PROJECT = "nakup-listopad-2026";

const STEPS = [
  { title: "Nahrajte nabídky", text: "PDF s textem, XLSX nebo CSV. Ke každému souboru přiřadíte dodavatele." },
  { title: "Zkontrolujte shody", text: "Jisté shody se spárují podle EAN nebo označení výrobce. O nejistých rozhodnete vy." },
  { title: "Porovnejte dodavatele", text: "Ceny na stejnou jednotku a bez DPH, včetně minimálních odběrů a známých podmínek." },
  { title: "Rozhodněte se", text: "Export obsahuje porovnání, neznámé údaje i odkazy na zdroje. Rozhodnutí zůstává na vás." },
];

function SectionHeading({ title, text }: { title: string; text: string }) {
  return (
    <div className="max-w-2xl">
      <h2 className="text-3xl leading-[1.15] font-medium tracking-[-0.02em] sm:text-4xl">{title}</h2>
      <p className="mt-3 text-base leading-relaxed text-muted-foreground sm:text-lg">{text}</p>
    </div>
  );
}

function Benefit({ title, text, children }: { title: string; text: string; children: React.ReactNode }) {
  return (
    <li className="flex flex-col gap-5 bg-background p-6 sm:p-8">
      <div>
        <h3 className="text-lg font-medium tracking-[-0.01em]">{title}</h3>
        <p className="mt-1.5 max-w-[46ch] text-sm leading-relaxed text-muted-foreground">{text}</p>
      </div>
      {/* Illustrative fragments of the interface, not controls. */}
      <div aria-hidden="true" className="mt-auto rounded-xl border bg-card p-4 text-table select-none">
        {children}
      </div>
    </li>
  );
}

export default async function LandingPage() {
  const workspace = await repository.getWorkspace(DEMO_PROJECT);
  if (!workspace) notFound();

  // The evidence fragment states what the demo project really computes.
  const { rows, suppliers } = buildComparison(workspace);
  const priced = rows.filter((row) => row.best);
  const bestTotal = priced.reduce((sum, row) => sum + (row.best?.lineTotal ?? 0), 0);
  const unknownShipping = suppliers.filter((item) => item.bestCount > 0 && item.shipping?.status === "unknown").length;

  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#obsah"
        className="fixed start-3 top-3 z-50 -translate-y-16 rounded-md bg-ink px-3 py-2 text-sm text-ink-foreground focus-visible:translate-y-0"
      >
        Přejít na obsah
      </a>
      <header className="sticky top-0 z-40 border-b bg-background/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-6 px-4 sm:px-6">
          <Link href="/" aria-label="Supplier Intelligence, úvodní stránka" className="rounded-md text-[0.9375rem]">
            <Wordmark />
          </Link>
          <nav aria-label="Hlavní navigace" className="ms-auto flex items-center gap-1 text-sm sm:gap-2">
            <a href="#produkt" className="hidden rounded-md px-2.5 py-1.5 text-muted-foreground transition-colors duration-150 hover:text-foreground md:block">
              Produkt
            </a>
            <a href="#jak-to-funguje" className="hidden rounded-md px-2.5 py-1.5 text-muted-foreground transition-colors duration-150 hover:text-foreground md:block">
              Jak to funguje
            </a>
            <Link href="/sign-in" className="hidden rounded-md px-2.5 py-1.5 text-muted-foreground transition-colors duration-150 hover:text-foreground sm:block">
              Přihlásit se
            </Link>
            <Button asChild size="lg" className="ms-1 px-3">
              <Link href="/dashboard">Vyzkoušet demo</Link>
            </Button>
          </nav>
        </div>
      </header>

      <main id="obsah" className="flex-1">
        <section className="mx-auto max-w-6xl px-4 pt-14 pb-20 sm:px-6 sm:pt-20 lg:pb-44">
          <div className="grid items-end gap-x-12 gap-y-6 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
            <h1 className="stage-in text-[2.75rem] leading-[1.05] font-medium tracking-[-0.03em] sm:text-6xl lg:text-[4.25rem]">
              Každá nabídka v&nbsp;jedné tabulce. Každá cena se&nbsp;zdrojem.
            </h1>
            <div>
              <p className="stage-in text-base leading-relaxed text-muted-foreground [--stage:1] sm:text-lg">
                Ceníky dodavatelů v PDF, XLSX a CSV převedeme na srovnatelné jednotkové ceny. Nejisté shody necháváme na vás a u každé hodnoty ukážeme stránku nebo buňku, odkud pochází.
              </p>
              <div className="stage-in mt-6 flex flex-wrap gap-2 [--stage:2]">
                <Button asChild className="h-11 px-4 text-[0.9375rem]">
                  <Link href="/dashboard">
                    Vyzkoušet demo
                    <ArrowRight aria-hidden="true" />
                  </Link>
                </Button>
                <Button asChild variant="outline" className="h-11 px-4 text-[0.9375rem]">
                  <a href="#jak-to-funguje">Jak to funguje</a>
                </Button>
              </div>
              <p className="stage-in mt-3 text-table text-muted-foreground [--stage:2]">
                Ukázka na smyšlených datech, bez registrace. Zpracování vlastních dokumentů připravujeme.
              </p>
            </div>
          </div>
          <div className="stage-in mt-12 [--stage:3] sm:mt-16">
            <ComparisonPreview workspace={workspace} />
          </div>
        </section>

        <section id="produkt" className="border-t bg-card/50 py-20 sm:py-28">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <SectionHeading
              title="Tři nabídky, tři formáty, jeden srovnatelný řádek"
              text="Stejný kabel, jak ho popsali tři dodavatelé: v kruhu, v balení a na metry. Původní zápis zůstává dohledatelný, porovnává se až přepočtená cena."
            />
            <div className="mt-12">
              <OfferFlow workspace={workspace} />
            </div>
          </div>
        </section>

        <section className="border-t py-20 sm:py-28">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <SectionHeading
              title="Přesnost má přednost před automatizací"
              text="Nesprávný automatický závěr je horší než požadavek na kontrolu. Proto produkt jasně odděluje, co je doložené, co je návrh a co nikdo neví."
            />
            <ul className="mt-12 grid gap-px overflow-hidden rounded-2xl border bg-border md:grid-cols-2">
              <Benefit
                title="Porozumění dokumentům"
                text="Z rozdílných ceníků vznikají stejná pole: produkt, jednotka, cena, minimální odběr a dodací lhůta. Každé si pamatuje svůj zdroj."
              >
                <dl className="space-y-1.5">
                  {[
                    ["Cena", "2 900,00 Kč/kruh", "Strana 1, řádek 9"],
                    ["Jednotka", "kruh = 100 m", "Strana 1, řádek 9"],
                    ["Dodací lhůta", "5 pracovních dní", "Strana 1, řádek 9"],
                  ].map(([label, value, source]) => (
                    <div key={label} className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3 sm:grid-cols-[6rem_minmax(0,1fr)_auto]">
                      <dt className="text-muted-foreground">{label}</dt>
                      <dd className="tabular">{value}</dd>
                      <dd className="tabular col-start-2 text-xs text-muted-foreground sm:col-start-3 sm:self-center">{source}</dd>
                    </div>
                  ))}
                </dl>
              </Benefit>
              <Benefit
                title="Párování produktů"
                text="Přesný EAN nebo označení výrobce se spáruje samo. Podobný název není důkaz totožnosti, takže čeká na vaše rozhodnutí."
              >
                <p className="font-mono text-xs">Jistič 16A 1P char. B</p>
                <p className="mt-1 flex items-center gap-1.5 text-warning">
                  <TriangleAlert className="size-3.5 shrink-0" />
                  Vypínací schopnost není uvedena
                </p>
                <p className="mt-3 flex gap-2">
                  <span className="rounded-md bg-primary px-2.5 py-1 font-medium text-primary-foreground">Potvrdit shodu</span>
                  <span className="rounded-md border px-2.5 py-1 font-medium">Zamítnout</span>
                </p>
              </Benefit>
              <Benefit
                title="Porovnání dodavatelů"
                text="Ceny bez DPH na stejnou jednotku, s dopočítaným minimálním odběrem. Nižší jednotková cena se nevydává za levnější nákup."
              >
                <dl className="tabular space-y-1.5">
                  <div className="flex justify-between gap-3">
                    <dt>Kabelmont</dt>
                    <dd>46,10 Kč/m</dd>
                  </div>
                  <div className="flex justify-between gap-3 text-warning">
                    <dt>Minimální odběr</dt>
                    <dd>500 m místo 200 m</dd>
                  </div>
                  <div className="flex justify-between gap-3 border-t pt-1.5">
                    <dt>Voltana</dt>
                    <dd>47,20 Kč/m</dd>
                  </div>
                </dl>
              </Benefit>
              <Benefit
                title="Doporučení s důkazy"
                text="Závěry se opírají o schválená data a odkazují na zdroje. Neznámá doprava není nula a neúplný součet nikdy nevypadá jako konečná cena."
              >
                <p className="tabular text-lg leading-tight font-medium tracking-[-0.01em]">
                  <span className="text-sm font-normal text-muted-foreground">alespoň </span>
                  {formatWholeCzk(bestTotal)}
                </p>
                <ul className="mt-2.5 space-y-1">
                  <li className="flex items-center gap-1.5">
                    <CircleCheck className="size-3.5 shrink-0 text-success" />
                    {priced.length} z {rows.length} položek s doloženou cenou
                  </li>
                  <li className="flex items-center gap-1.5 text-warning">
                    <TriangleAlert className="size-3.5 shrink-0" />
                    Doprava neznámá u {unknownShipping} z vybraných dodavatelů
                  </li>
                </ul>
              </Benefit>
            </ul>
          </div>
        </section>

        <section id="jak-to-funguje" className="border-t bg-card/50 py-20 sm:py-28">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <SectionHeading
              title="Jak to funguje"
              text="Čtyři kroky od složky s nabídkami k podkladu, za který se můžete zaručit."
            />
            <ol className="mt-12 grid gap-px overflow-hidden rounded-2xl border bg-border sm:grid-cols-2 lg:grid-cols-4">
              {STEPS.map((step, index) => (
                <li key={step.title} className="bg-background p-6">
                  <span className="tabular block font-mono text-sm text-muted-foreground" aria-hidden="true">
                    {index + 1}
                  </span>
                  <h3 className="mt-6 text-base font-medium tracking-[-0.01em]">{step.title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{step.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="px-4 py-20 sm:px-6 sm:py-28">
          <div className="mx-auto flex max-w-6xl flex-wrap items-end justify-between gap-8 rounded-2xl bg-ink p-8 text-ink-foreground sm:p-12">
            <div className="max-w-2xl">
              <h2 className="text-3xl leading-[1.15] font-medium tracking-[-0.02em] sm:text-4xl">
                Otevřete si ukázkový nákup a dohledejte původ kterékoli ceny
              </h2>
              <p className="mt-3 text-base leading-relaxed text-ink-muted">
                Demo běží na smyšlených dodavatelích a cenách, bez registrace. Zpracování vlastních dokumentů připravujeme.
              </p>
            </div>
            <Button asChild className="h-11 bg-ink-foreground px-4 text-[0.9375rem] text-ink hover:bg-ink-foreground/85">
              <Link href="/dashboard">
                Vyzkoušet demo
                <ArrowRight aria-hidden="true" />
              </Link>
            </Button>
          </div>
        </section>
      </main>

      <footer className="border-t">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-3 px-4 py-8 text-sm sm:px-6">
          <Wordmark />
          <nav aria-label="Odkazy v zápatí" className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
            <a href="#produkt" className="py-1 transition-colors duration-150 hover:text-foreground">Produkt</a>
            <a href="#jak-to-funguje" className="py-1 transition-colors duration-150 hover:text-foreground">Jak to funguje</a>
            <Link href="/sign-in" className="py-1 transition-colors duration-150 hover:text-foreground">Přihlásit se</Link>
          </nav>
          <p className="text-table text-muted-foreground lg:ms-auto">Všechny firmy, ceny a dokumenty v ukázce jsou smyšlené.</p>
        </div>
      </footer>
    </div>
  );
}
