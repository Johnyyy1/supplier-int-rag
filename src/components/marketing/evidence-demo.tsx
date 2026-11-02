"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { ArrowDown, FileSpreadsheet, FileText, TextCursorInput } from "lucide-react";
import { OfferStateLabel } from "@/components/workspace/offer-state";
import type { OfferState } from "@/lib/domain/comparison";
import type { DocumentFormat } from "@/lib/domain/types";
import { cn } from "@/lib/utils";

export interface EvidenceCell {
  id: string;
  supplier: string;
  supplierName: string;
  primary: string;
  secondary?: string;
  flag: boolean;
  isBest: boolean;
  isNumber: boolean;
  state: OfferState;
  filename: string;
  format: DocumentFormat;
  locator: string;
  source: { before: string; value: string; after: string };
  originalPrice: string;
  originalUnit: string;
  conversion: string;
  normalized: string;
  calculation: string | null;
  unknowns: string[];
}

export interface EvidenceRow {
  id: string;
  name: string;
  quantity: string;
  cells: (EvidenceCell | null)[];
}

const ICON = { pdf: FileText, xlsx: FileSpreadsheet, csv: TextCursorInput };

export function EvidenceDemo({ rows, suppliers, initial }: { rows: EvidenceRow[]; suppliers: string[]; initial: string }) {
  const [selectedId, setSelectedId] = useState(initial);
  const root = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLElement>(null);
  const [thread, setThread] = useState("");
  const selected = rows.flatMap((row) => row.cells).find((cell) => cell?.id === selectedId) as EvidenceCell;
  const product = rows.find((row) => row.cells.some((cell) => cell?.id === selectedId))?.name;
  const Icon = ICON[selected.format];

  useLayoutEffect(() => {
    const measure = () => {
      const box = root.current?.getBoundingClientRect();
      const cell = root.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.getBoundingClientRect();
      const side = panel.current?.getBoundingClientRect();
      if (!box || !cell || !side || !ring.current) return;
      const x = cell.left - box.left;
      const y = cell.top - box.top;
      ring.current.style.transform = `translate(${x}px, ${y}px)`;
      ring.current.style.width = `${cell.width}px`;
      ring.current.style.height = `${cell.height}px`;
      ring.current.dataset.ready = "";
      // The thread follows the row rule, so it never crosses another price.
      const bottom = y + cell.height;
      const end = side.left - box.left;
      const inPanel = 60;
      setThread(side.left > cell.right ? `M${x + cell.width} ${bottom} H${end - 18} Q${end - 8} ${bottom} ${end - 8} ${bottom - 10} V${inPanel + 10} Q${end - 8} ${inPanel} ${end} ${inPanel}` : "");
    };
    measure();
    const resize = new ResizeObserver(measure);
    if (root.current) resize.observe(root.current);
    return () => resize.disconnect();
  }, [selectedId]);

  const select = (id: string) => {
    setSelectedId(id);
    // On stacked layouts the panel sits below the table: bring the answer into view.
    if (panel.current && panel.current.getBoundingClientRect().top > innerHeight * 0.6 && matchMedia("(max-width: 1023px)").matches) {
      panel.current.scrollIntoView({ block: "center" });
    }
  };

  return (
    <div ref={root} className="si-l-evidence" data-ui>
      <div className="si-l-evTableWrap">
        <table className="si-l-evTable">
          <caption className="sr-only">Ukázkové porovnání. Vyberte cenu a zobrazí se její zdroj.</caption>
          <thead>
            <tr>
              <th scope="col">Produkt<small>Kč za jednotku, bez DPH</small></th>
              {suppliers.map((name) => <th key={name} scope="col">{name}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <th scope="row">{row.name}<small className="tabular">{row.quantity}</small></th>
                {row.cells.map((cell, index) => (
                  <td key={suppliers[index]}>
                    {cell ? (
                      <button
                        type="button"
                        aria-pressed={cell.id === selectedId}
                        aria-label={`${suppliers[index]}: ${cell.primary}${cell.secondary ? `, ${cell.secondary}` : ""}. Zobrazit zdroj`}
                        onClick={() => select(cell.id)}
                        data-best={cell.isBest ? "" : undefined}
                      >
                        <small className="si-l-evCellLabel">{suppliers[index]}</small>
                        <span className={cn("tabular", !cell.isNumber && "si-l-unknown")}>
                          {cell.isBest && <ArrowDown size={12} strokeWidth={2.5} aria-hidden="true" />}
                          {cell.primary}
                        </span>
                        <small className={cn("tabular", cell.flag && "si-l-flag")}>{cell.secondary ?? " "}</small>
                      </button>
                    ) : <small className="si-l-evNone">Nenabízí</small>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <span ref={ring} className="si-l-evRing" aria-hidden="true" />
      </div>

      {thread && (
        <svg className="si-l-evThread" aria-hidden="true">
          <path key={selectedId} d={thread} pathLength={1} />
        </svg>
      )}

      <aside ref={panel} className="si-l-evPanel" aria-label="Zdroj vybrané ceny">
        <p className="sr-only" role="status">{selected.supplier}, {product}: {selected.normalized}. {selected.locator}.</p>
        <div key={selectedId} className="si-l-evPanelBody">
          <div className="si-l-evHead">
            <span className="si-l-fileIcon" data-format={selected.format}><Icon size={18} strokeWidth={1.5} aria-hidden="true" /></span>
            <div>
              <p className="si-l-evFile">{selected.filename}</p>
              <p className="si-l-evWhere tabular">{selected.locator}</p>
            </div>
          </div>
          <p className="si-l-evSource" data-format={selected.format}>
            {selected.source.before}<mark>{selected.source.value}</mark>{selected.source.after}
          </p>
          <dl>
            <div><dt>Dodavatel</dt><dd>{selected.supplierName}</dd></div>
            <div><dt>Původní cena</dt><dd className="tabular">{selected.originalPrice}</dd></div>
            <div><dt>Původní jednotka</dt><dd className="tabular">{selected.originalUnit}<small>{selected.conversion}</small></dd></div>
          </dl>
          <div className="si-l-evResult">
            <p className="si-l-evNorm tabular">{selected.normalized}</p>
            {selected.calculation && <p className="si-l-evCalc tabular">{selected.calculation}</p>}
          </div>
          <div className="si-l-evState">
            <OfferStateLabel state={selected.state} />
            {selected.unknowns.length > 0 && (
              <ul>{selected.unknowns.map((item) => <li key={item}>{item}</li>)}</ul>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
