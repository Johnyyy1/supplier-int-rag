import { buildComparison } from "@/lib/domain/comparison";
import type { OfferLine, ProjectWorkspace } from "@/lib/domain/types";
import { formatCzk, formatLocator, formatPercent, formatPrice, formatQuantity } from "@/lib/format";
import { SourceLinks } from "./source-links";

const PRODUCT = "cyky-3x25";
const SUPPLIERS = ["voltana", "severka", "kabelmont"] as const;
const NEIGHBOURS = ["cyky-3x15", "cyky-3x25", "cyky-5x25"];
// Stable reference, so the client island's effect does not rerun.
const LINKS = SUPPLIERS;

function linesOf(workspace: ProjectWorkspace, supplier: string) {
  const offer = workspace.offers.find((item) => item.supplierId === supplier);
  return NEIGHBOURS.flatMap((product) =>
    workspace.offerLines.filter((line) => line.offerId === offer?.id && line.requirementId.endsWith(`-${product}`)),
  );
}

const isTarget = (line: OfferLine) => line.requirementId.endsWith(`-${PRODUCT}`);
const rowNumber = (line: OfferLine) => {
  const locator = line.evidence[0].sourceLocator;
  return locator.kind === "pdf" ? locator.row : locator.kind === "csv" ? locator.row : Number(locator.cell.slice(1));
};

/** Three real document fragments and the one comparison they become. */
export function ChaosToClarity({ workspace }: { workspace: ProjectWorkspace }) {
  const row = buildComparison(workspace, {}, SUPPLIERS).rows.find((item) => item.product.id === PRODUCT);
  if (!row) return null;
  const offers = SUPPLIERS.flatMap((id) => row.offers.filter((offer) => offer.supplier.id === id));
  const filename = (supplier: string) =>
    workspace.documents.find((item) => item.supplierId === supplier)?.filename ?? "";
  const pdf = linesOf(workspace, "voltana");
  const xlsx = linesOf(workspace, "severka");
  const csv = linesOf(workspace, "kabelmont");
  const xlsxRows = xlsx.map(rowNumber);
  const xlsxFirst = Math.min(...xlsxRows);
  const xlsxLast = Math.max(...xlsxRows);

  return (
    <section id="produkt" className="si-l-section si-l-chaos" aria-labelledby="chaos-title">
      <div className="si-l-wrap">
        <div className="si-l-chaosHead">
          <div>
            <p className="si-l-eyebrow">Problém</p>
            <h2 id="chaos-title" className="si-l-h1">Různé nabídky.<br />Jeden přehled.</h2>
          </div>
          <p className="si-l-lede">
            Stejný kabel, tři zápisy: v kruhu, v balení a na metry. Porovnává se přepočtená cena a původní řádek zůstává dohledatelný.
          </p>
        </div>

        <div className="si-l-stage" data-ui>
          <div className="si-l-docs">
            <figure className="si-l-pdf" data-src="voltana">
              <figcaption className="si-l-docTag">{filename("voltana")}</figcaption>
              <div className="si-l-pdfPage">
                <p className="si-l-pdfTitle">Cenová nabídka</p>
                <p className="si-l-pdfMeta">Voltana CZ a.s. · č. NA-2026-1184 · strana 1</p>
                <table>
                  <thead><tr><th scope="col">Označení</th><th scope="col">MJ</th><th scope="col">Kč/MJ</th></tr></thead>
                  <tbody>
                    {pdf.map((line) => (
                      <tr key={line.id} {...(isTarget(line) ? { "data-hit": "", "data-link-from": "voltana" } : {})}>
                        <td>{line.originalDescription}</td>
                        <td>{line.originalUnit}</td>
                        <td className="tabular">{formatPrice(line.originalPrice as number)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </figure>

            <figure className="si-l-xlsx" data-src="severka">
              <figcaption className="si-l-docTag">{filename("severka")}</figcaption>
              <div className="si-l-sheet">
                <table>
                  <thead>
                    <tr><th scope="col" aria-label="Řádek" /><th scope="col">B</th><th scope="col">D</th><th scope="col">E</th></tr>
                  </thead>
                  <tbody>
                    {Array.from({ length: xlsxLast - xlsxFirst + 1 }, (_, index) => {
                      const number = xlsxFirst + index;
                      const line = xlsx.find((item) => rowNumber(item) === number);
                      return (
                        <tr key={number} {...(line && isTarget(line) ? { "data-hit": "", "data-link-from": "severka" } : {})}>
                          <th scope="row">{number}</th>
                          <td>{line?.originalDescription}</td>
                          <td>{line?.originalUnit}</td>
                          <td className="tabular">{line && formatPrice(line.originalPrice as number)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <p className="si-l-sheetTab">Ceník</p>
              </div>
            </figure>

            <figure className="si-l-csv" data-src="kabelmont">
              <figcaption className="si-l-docTag">{filename("kabelmont")}</figcaption>
              <pre className="si-l-csvBody">
                <code>
                  <span className="si-l-csvHead">kod;popis;mj;cena;moq</span>
                  {csv.map((line) => (
                    <span key={line.id} {...(isTarget(line) ? { "data-hit": "", "data-link-from": "kabelmont" } : {})}>
                      {[line.originalSku, line.originalDescription, line.originalUnit, formatPrice(line.originalPrice as number), line.minimumOrderQuantity].join(";")}
                    </span>
                  ))}
                </code>
              </pre>
            </figure>
          </div>

          <figure className="si-l-result">
            <figcaption>
              <span>{row.product.canonicalName}</span>
              <span className="tabular">Požadováno {formatQuantity(row.requirement.requiredQuantity, row.requirement.requiredUnit)}</span>
            </figcaption>
            <ul>
              {offers.map((offer, index) => {
                const isBest = row.best?.line.id === offer.line.id;
                const price = offer.line.evidence.find((item) => item.fieldName === "Cena");
                return (
                  <li
                    key={offer.line.id}
                    data-src={offer.supplier.id}
                    data-link-to={offer.supplier.id}
                    data-best={isBest ? "" : undefined}
                    style={{ "--i": index } as React.CSSProperties}
                  >
                    <span className="si-l-resultName">
                      {offer.supplier.shortName}
                      {isBest && <em>nejnižší cena</em>}
                    </span>
                    <strong className="tabular">{formatCzk(offer.unitPrice as number)}/{offer.unit}</strong>
                    <span className="si-l-resultMeta tabular">{price?.originalValue}{price && <> · {formatLocator(price.sourceLocator)}</>}</span>
                  </li>
                );
              })}
            </ul>
            {row.spreadPercent !== null && (
              <p className="si-l-resultNote tabular">Rozdíl mezi nabídkami {formatPercent(row.spreadPercent)}. Ceny bez DPH.</p>
            )}
          </figure>
          <SourceLinks suppliers={LINKS} />
        </div>
        <p className="si-l-footnote">Ukázková data. Dodavatelé i ceny jsou smyšlené.</p>
      </div>
    </section>
  );
}
