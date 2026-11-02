import { ArrowDown, Check, FileSpreadsheet, FileText, TextCursorInput, TriangleAlert, Upload } from "lucide-react";
import { DocumentStatusLabel } from "@/components/status";
import { OfferStateLabel, offerCellContent } from "@/components/workspace/offer-state";
import { buildComparison } from "@/lib/domain/comparison";
import type { DocumentFormat, ProjectWorkspace } from "@/lib/domain/types";
import { countOf, formatDate, formatLocator, formatQuantity, ITEMS } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Walkthrough, type WalkthroughStep } from "./walkthrough";

const SUPPLIERS = ["severka", "voltana", "kabelmont"];
const ICON: Record<DocumentFormat, typeof FileText> = { pdf: FileText, xlsx: FileSpreadsheet, csv: TextCursorInput };

function UploadPanel({ workspace }: { workspace: ProjectWorkspace }) {
  return (
    <div className="si-l-upload">
      <p className="si-l-drop"><Upload size={16} strokeWidth={1.75} aria-hidden="true" />PDF s textem, XLSX nebo CSV</p>
      <ul>
        {workspace.documents.map((document) => {
          const Icon = ICON[document.format];
          const supplier = workspace.suppliers.find((item) => item.id === document.supplierId);
          const offer = workspace.offers.find((item) => item.sourceDocumentId === document.id);
          const count = workspace.offerLines.filter((line) => line.offerId === offer?.id).length;
          return (
            <li key={document.id}>
              <span className="si-l-fileIcon" data-format={document.format}><Icon size={18} strokeWidth={1.5} aria-hidden="true" /></span>
              <div className="si-l-fileMain">
                <p>{supplier?.shortName}</p>
                <p className="si-l-fileName">{document.filename}</p>
                <p className="si-l-fileMeta tabular">{document.format.toUpperCase()} · {countOf(count, ITEMS)} · {formatDate(document.uploadedAt)}</p>
                {document.processingNote && <p className="si-l-fileNote">{document.processingNote}</p>}
              </div>
              <DocumentStatusLabel status={document.processingStatus} />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ExtractPanel({ workspace }: { workspace: ProjectWorkspace }) {
  const offer = workspace.offers.find((item) => item.supplierId === "voltana");
  const lines = workspace.offerLines.filter((line) => line.offerId === offer?.id);
  const line = lines.find((item) => item.requirementId.endsWith("-cyky-3x25"));
  const document = workspace.documents.find((item) => item.id === offer?.sourceDocumentId);
  const supplier = workspace.suppliers.find((item) => item.id === offer?.supplierId);
  if (!line || !document) return null;
  const field = (name: string) => line.evidence.find((item) => item.fieldName === name);
  const price = field("Cena");
  const unit = field("Jednotka");
  const nearby = lines.slice(lines.indexOf(line) - 1, lines.indexOf(line) + 2);

  return (
    <div className="si-l-extract">
      <figure className="si-l-extractSource">
        <figcaption>{document.filename}</figcaption>
        <table>
          <tbody>
            {nearby.map((item) => (
              <tr key={item.id} data-hit={item.id === line.id ? "" : undefined}>
                <td>{item.originalDescription}{item.id === line.id && <sup>1</sup>}</td>
                <td>{item.originalUnit}{item.id === line.id && <sup>2</sup>}</td>
                <td className="tabular">{item.originalPrice?.toLocaleString("cs-CZ", { minimumFractionDigits: 2 })}{item.id === line.id && <sup>3</sup>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </figure>
      <div className="si-l-extractArrow" aria-hidden="true"><ArrowDown size={16} strokeWidth={1.75} /></div>
      <dl className="si-l-fields">
        <div><dt><sup>1</sup>Původní název</dt><dd>{line.originalDescription}</dd></div>
        <div><dt><sup>2</sup>Jednotka</dt><dd className="tabular">{unit?.extractedValue}</dd></div>
        <div><dt><sup>3</sup>Cena</dt><dd className="tabular">{price?.extractedValue}</dd></div>
        <div><dt>Dodavatel</dt><dd>{supplier?.name}</dd></div>
        <div><dt>Dodací lhůta</dt><dd className="tabular">{field("Dodací lhůta")?.extractedValue}</dd></div>
        <div><dt>Zdroj</dt><dd className="tabular">{price && formatLocator(price.sourceLocator)}</dd></div>
      </dl>
      <p className="si-l-extractMore tabular">{countOf(lines.length, ITEMS)} z této nabídky má stejnou strukturu.</p>
    </div>
  );
}

function MatchPanel({ workspace }: { workspace: ProjectWorkspace }) {
  const { rows } = buildComparison(workspace, {}, SUPPLIERS);
  const pick = (product: string, supplier: string) => {
    const row = rows.find((item) => item.product.id === product);
    const offer = row?.offers.find((item) => item.supplier.id === supplier);
    return row && offer ? { row, offer } : null;
  };
  const cases = [
    { key: "exact", data: pick("jistic-b16", "severka") },
    { key: "probable", data: pick("jistic-b16", "voltana") },
    { key: "alternative", data: pick("jistic-c32", "kabelmont") },
  ];

  return (
    <ul className="si-l-match">
      {cases.map(({ key, data }) => {
        if (!data) return null;
        const { match } = data.offer.line;
        return (
          <li key={key} data-kind={key}>
            <div className="si-l-matchHead">
              <OfferStateLabel state={data.offer.state} />
              <span>{data.offer.supplier.shortName}</span>
            </div>
            <p className="si-l-matchPair">
              <span>{data.offer.line.originalDescription}</span>
              <span aria-hidden="true">→</span>
              <span>{data.row.product.canonicalName}</span>
            </p>
            {key === "probable" ? (
              <>
                <p className="si-l-matchWhy">{match.explanation}</p>
                <ul className="si-l-matchFacts">
                  {match.agreements.map((item) => <li key={item}><Check size={13} strokeWidth={2} aria-hidden="true" />{item}</li>)}
                  {match.differences.map((item) => <li key={item} data-diff><TriangleAlert size={13} strokeWidth={2} aria-hidden="true" />{item}</li>)}
                </ul>
                <p className="si-l-matchAsk">Do porovnání vstoupí až po vašem potvrzení.</p>
              </>
            ) : key === "exact" ? (
              <>
                <p className="si-l-matchWhy">{match.explanation}</p>
                <ul className="si-l-matchFacts">
                  {match.agreements.map((item) => <li key={item}><Check size={13} strokeWidth={2} aria-hidden="true" />{item}</li>)}
                </ul>
              </>
            ) : (
              <p className="si-l-matchWhy">{match.differences[0]}. Mimo srovnání cen.</p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function ComparePanel({ workspace }: { workspace: ProjectWorkspace }) {
  const { rows, suppliers } = buildComparison(workspace, {}, SUPPLIERS);
  const shown = ["cyky-3x25", "cyky-5x25", "jistic-b16", "cya-6", "chranic-40"].flatMap((id) => rows.filter((row) => row.product.id === id));

  return (
    <table className="si-l-compare">
      <thead>
        <tr>
          <th scope="col">Produkt<small>Kč za jednotku, bez DPH</small></th>
          {suppliers.map(({ supplier }) => <th key={supplier.id} scope="col">{supplier.shortName}</th>)}
        </tr>
      </thead>
      <tbody>
        {shown.map((row) => {
          const price = row.best?.line.evidence.find((item) => item.fieldName === "Cena");
          return (
            <tr key={row.requirement.id}>
              <th scope="row">
                {row.product.canonicalName}
                <small className="tabular">{formatQuantity(row.requirement.requiredQuantity, row.requirement.requiredUnit)}</small>
                {row.best && price && <small className="tabular">Zdroj: {row.best.supplier.shortName}, {formatLocator(price.sourceLocator)}</small>}
              </th>
              {suppliers.map(({ supplier }) => {
                const offer = row.offers.find((item) => item.supplier.id === supplier.id);
                const content = offer && offerCellContent(offer);
                const isBest = offer && row.best?.line.id === offer.line.id;
                return (
                  <td key={supplier.id} data-label={supplier.shortName} data-best={isBest ? "" : undefined}>
                    {content ? (
                      <>
                        <span className={cn("tabular", offer.unitPrice === null && "si-l-unknown")}>{content.primary}</span>
                        {content.secondary && <small className={cn("tabular", content.flag && "si-l-flag")}>{content.secondary}</small>}
                      </>
                    ) : <small>Nenabízí</small>}
                  </td>
                );
              })}
            </tr>
          );
        })}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">Doprava</th>
          {suppliers.map(({ supplier, shipping }) => (
            <td key={supplier.id} data-label={supplier.shortName}>
              {shipping?.status === "known"
                ? <small>{shipping.description}</small>
                : <small className="si-l-flag">Neznámá, nepočítá se jako nula</small>}
            </td>
          ))}
        </tr>
      </tfoot>
    </table>
  );
}

/** Server-renders all four states; only the step switching is client code. */
export function WalkthroughSection({ workspace }: { workspace: ProjectWorkspace }) {
  const steps: WalkthroughStep[] = [
    { id: "upload", label: "Nahrát", tab: "Dokumenty", title: "Všechny nabídky na jednom místě.", text: "PDF s textem, XLSX nebo CSV. Ke každému souboru přiřadíte dodavatele a hned vidíte, co je potřeba zkontrolovat.", panel: <UploadPanel workspace={workspace} /> },
    { id: "extract", label: "Vytěžit", tab: "Položky", title: "Z řádku v dokumentu jsou data.", text: "Název, jednotka a cena dostanou stejnou strukturu. Každé pole si pamatuje, kde v dokumentu leží.", panel: <ExtractPanel workspace={workspace} /> },
    { id: "match", label: "Spárovat", tab: "Párování produktů", title: "Jisté spáruje. Nejisté ukáže vám.", text: "Přesný EAN nebo označení výrobce stačí. Podobný název ne: u něj vidíte, co sedí a co chybí.", panel: <MatchPanel workspace={workspace} /> },
    { id: "compare", label: "Porovnat", tab: "Porovnání", title: "Srovná jen to, co srovnat jde.", text: "Ceny bez DPH na stejné jednotce, minimální odběry a podmínky. Co nabídka neuvádí, zůstává označené jako neznámé.", panel: <ComparePanel workspace={workspace} /> },
  ];
  return (
    <section id="jak-to-funguje" className="si-l-walkSection" aria-label="Jak to funguje">
      <Walkthrough steps={steps} projectName={workspace.project.name} />
    </section>
  );
}
