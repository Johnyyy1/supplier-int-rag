"use client";

import { useState, type ReactNode } from "react";
import { Tabs } from "radix-ui";
import { pointerFocus } from "./pointer-focus";
import { FilePage, FileSheet } from "./value-visuals";

function UploadFigure() {
  return (
    <div className="si-fig si-figUpload" role="img" aria-label="Tři nabídky ve formátech XLSX, PDF a CSV.">
      <div><FileSheet /><p>Severka</p></div>
      <div><FilePage format="PDF" /><p>Voltana</p></div>
      <div><FilePage format="CSV" /><p>Kabelmont</p></div>
    </div>
  );
}

function ExtractFigure() {
  return (
    <div className="si-fig si-figExtract">
      <p className="si-figExtract-raw tabular">
        <mark data-field="1">CYKY-J 3x2,5</mark> kruh <mark data-field="2">100&nbsp;m</mark>{" "}
        <mark data-field="3">2&nbsp;900,00&nbsp;Kč</mark>
      </p>
      <dl>
        <div data-field="1"><dt>Produkt</dt><dd>CYKY-J 3×2,5</dd></div>
        <div data-field="2"><dt>Balení</dt><dd className="tabular">100&nbsp;m</dd></div>
        <div data-field="3"><dt>Cena bez DPH</dt><dd className="tabular">2&nbsp;900&nbsp;Kč</dd></div>
      </dl>
    </div>
  );
}

function MatchFigure() {
  return (
    <div className="si-fig si-figMatch">
      <ul>
        <li>Kabel CYKY-J 3x2,5 (kruh 100&nbsp;m)<span>EAN</span></li>
        <li>CYKY-J 3x2,5 kruh 100&nbsp;m<span>Kód</span></li>
        <li>KAB CYKY-J 3x2.5<span>EAN</span></li>
      </ul>
      <span className="si-figMatch-brace" aria-hidden="true" />
      <p>Kabel CYKY-J 3×2,5</p>
    </div>
  );
}

const OFFERS = [
  { supplier: "Voltana", price: "29,00", extra: 0 },
  { supplier: "Severka", price: "29,80", extra: 0.8 },
  { supplier: "Kabelmont", price: "30,20", extra: 1.2 },
];

function CompareFigure() {
  return (
    <div className="si-fig si-figCompare">
      <p>Kabel CYKY-J 3×2,5, cena za metr bez DPH</p>
      <ul>
        {OFFERS.map(({ supplier, price, extra }) => (
          <li key={supplier} data-best={!extra || undefined}>
            <span>{supplier}</span>
            <b className="tabular">{price}&nbsp;Kč</b>
            {/* The bar shows only the difference from the lowest price, and says so in words. */}
            <span className="si-figCompare-delta tabular">
              <i style={{ transform: `scaleX(${extra / 1.2})` }} />
              {extra ? `+${extra.toFixed(2).replace(".", ",")} Kč` : "Nejnižší"}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const STEPS: { label: string; title: string; text: string; figure: ReactNode }[] = [
  {
    label: "Nahrát",
    title: "Nahrajete nabídky",
    text: "PDF s textem, XLSX nebo CSV, každý dodavatel ve\u00a0svém formátu.",
    figure: <UploadFigure />,
  },
  {
    label: "Vytěžit",
    title: "Získáte strukturovaná data",
    text: "Položky, ceny, jednotky a podmínky dostanou jednotnou podobu.",
    figure: <ExtractFigure />,
  },
  {
    label: "Spárovat",
    title: "Ověříte shody produktů",
    text: "Jasné shody jsou připravené, o těch nejasných rozhodujete vy.",
    figure: <MatchFigure />,
  },
  {
    label: "Porovnat",
    title: "Porovnáte dodavatele",
    text: "Ceny na stejné jednotce, podmínky i zdroje vedle sebe.",
    figure: <CompareFigure />,
  },
];

export function ProcessRail() {
  const [active, setActive] = useState(0);

  return (
    <Tabs.Root value={String(active)} onValueChange={(value) => setActive(Number(value))} className="si-l-process">
      <Tabs.List aria-label="Kroky postupu" className="si-l-rail">
        <span className="si-l-railLine" aria-hidden="true">
          <i style={{ transform: `scaleX(${active / (STEPS.length - 1)})` }} />
        </span>
        <span className="si-l-railPuck" style={{ transform: `translateX(${active * 100}%)` }} aria-hidden="true" />
        {STEPS.map(({ label }, index) => (
          <Tabs.Trigger key={label} value={String(index)} className="si-l-railStep" data-done={index < active || undefined} {...pointerFocus}>
            <span className="si-l-railNode tabular" aria-hidden="true">{index + 1}</span>
            {label}
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      <div className="si-l-swap">
        {STEPS.map(({ label, title, text, figure }, index) => (
          <Tabs.Content key={label} value={String(index)} forceMount tabIndex={-1} className="si-l-swapPanel si-l-step">
            <div>
              <h3 className="si-l-stepTitle">{title}</h3>
              <p className="si-l-lede">{text}</p>
            </div>
            <div className="si-l-stepStage">{figure}</div>
          </Tabs.Content>
        ))}
      </div>
    </Tabs.Root>
  );
}
