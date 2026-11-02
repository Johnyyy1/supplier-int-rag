"use client";

import { useId, useState } from "react";
import { Check, ChevronDown, FileText } from "lucide-react";

// All three visuals follow one demo line: Voltana, CYKY-J 3x2,5, kruh 100 m, 2 900 Kč.

export function FilePage({ format }: { format: "PDF" | "CSV" }) {
  return (
    <span className="si-file si-filePage" data-format={format}>
      <span className="si-filePageSheet">
        <b>{format}</b>
        <i /><i /><i data-hit /><i /><i />
      </span>
    </span>
  );
}

export function FileSheet() {
  return (
    <span className="si-file si-fileSheet">
      <i data-hit />
      <b>XLSX</b>
    </span>
  );
}

export function ConsolidationVisual() {
  return (
    <div
      className="si-mv si-mvA"
      tabIndex={0}
      role="img"
      aria-label="Nabídka v PDF a ceník v XLSX spojené do jednoho záznamu: Kabel CYKY-J 3×2,5, Voltana 29,00 Kč za metr, Severka 29,80 Kč za metr."
    >
      <div className="si-mvA-files">
        <FilePage format="PDF" />
        <FileSheet />
      </div>
      <svg className="si-mvA-links" viewBox="0 0 100 232" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 78C50 78 50 106 100 106" />
        <path d="M0 158C50 158 50 126 100 126" />
        <path d="M0 78C50 78 50 106 100 106" pathLength={1} data-flow="pdf" />
        <path d="M0 158C50 158 50 126 100 126" pathLength={1} data-flow="xlsx" />
      </svg>
      <div className="si-mvA-record">
        <p>Kabel CYKY-J 3×2,5</p>
        <dl>
          <div data-source="pdf"><dt>Voltana</dt><dd className="tabular">29,00 Kč/m</dd></div>
          <div data-source="xlsx"><dt>Severka</dt><dd className="tabular">29,80 Kč/m</dd></div>
        </dl>
      </div>
    </div>
  );
}

// One path per weight: a tick for each metre of the roll, longer on every tenth.
const metres = Array.from({ length: 100 }, (_, index) => index + 1);
const MINOR_TICKS = metres.filter((m) => m % 10).map((m) => `M${m} 12V30`).join("");
const MAJOR_TICKS = metres.filter((m) => !(m % 10)).map((m) => `M${m} 4V30`).join("");

export function NormalizationVisual() {
  return (
    <div
      className="si-mv si-mvB"
      tabIndex={0}
      role="img"
      aria-label="Přepočet ceny: 2 900 Kč za 100 metrů je 29 Kč za metr."
    >
      <p className="si-mvB-raw tabular">2&nbsp;900&nbsp;Kč&nbsp;/&nbsp;100&nbsp;m</p>
      <div className="si-mvB-roll">
        <svg viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true">
          <path d={MINOR_TICKS} />
          <path d={MAJOR_TICKS} data-major />
        </svg>
        <span className="si-mvB-metre" />
        <span className="si-mvB-one tabular">1&nbsp;m</span>
      </div>
      <p className="si-mvB-value tabular">
        29<span>Kč/m</span>
        <small>2&nbsp;900&nbsp;÷&nbsp;100</small>
      </p>
    </div>
  );
}

export function ProvenanceVisual() {
  const [pinned, setPinned] = useState(false);
  const [hovered, setHovered] = useState(false);
  const detailId = useId();

  return (
    <div
      className="si-mv si-mvC"
      data-open={pinned || hovered || undefined}
      // Mouse only: a tap must toggle the disclosure, not latch it open through :hover.
      onPointerEnter={(event) => event.pointerType === "mouse" && setHovered(true)}
      onPointerLeave={() => setHovered(false)}
    >
      <div className="si-mvC-group">
        <p className="si-mvC-value tabular">
          29,00<span>Kč/m</span>
          <em><Check aria-hidden="true" strokeWidth={2.5} />Ověřeno</em>
        </p>
        <span className="si-mvC-thread" aria-hidden="true" />
        <button
          type="button"
          className="si-mvC-source"
          aria-expanded={pinned}
          aria-controls={detailId}
          onClick={() => setPinned(!pinned)}
        >
          <FileText aria-hidden="true" strokeWidth={1.5} />
          <span>
            <b>Voltana_nabidka_NA-2026-1184.pdf</b>
            Strana 1, řádek 9
          </span>
          <ChevronDown aria-hidden="true" strokeWidth={1.75} />
        </button>
        <div id={detailId} className="si-mvC-detail">
          <span className="si-mvC-row tabular" aria-hidden="true">9</span>
          <p>CYKY-J 3x2,5 kruh 100&nbsp;m</p>
          <mark className="tabular">2&nbsp;900,00&nbsp;Kč/kruh</mark>
        </div>
      </div>
    </div>
  );
}
