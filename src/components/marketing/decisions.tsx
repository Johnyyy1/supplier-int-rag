import { buildComparison } from "@/lib/domain/comparison";
import type { MatchMethod, ProjectWorkspace } from "@/lib/domain/types";
import { costScenarios, reviewScenarios } from "@/lib/landing-demo";
import { CostExplorer } from "./cost-explorer";
import { ReviewDemo } from "./review-demo";

const SUPPLIERS = ["severka", "voltana", "kabelmont"];
const METHOD: Partial<Record<MatchMethod, string>> = { ean: "EAN", manufacturer_mpn: "kód výrobce" };

export function Decisions({ workspace }: { workspace: ProjectWorkspace }) {
  const { rows } = buildComparison(workspace, {}, SUPPLIERS);
  const same = rows.find((row) => row.product.id === "cyky-3x25");
  const cost = rows.find((row) => row.product.id === "cyky-5x25");
  const review = rows.find((row) => row.product.id === "jistic-b16");
  if (!same || !cost || !review) return null;

  return (
    <section className="si-l-section si-l-decide" aria-labelledby="decide-title">
      <div className="si-l-wrap">
        <div className="si-l-decideHead">
          <h2 id="decide-title" className="si-l-h2">Postaveno pro skutečná rozhodnutí.</h2>
        </div>
        <div className="si-l-bento">
          <article className="si-l-bentoCost">
            <h3 className="si-l-h3">Nejnižší cena není vždy nejnižší nákup.</h3>
            <p className="si-l-body">Změňte množství a sledujte, co s výsledkem udělá minimální odběr.</p>
            <CostExplorer
              scenarios={costScenarios(workspace, "cyky-5x25", [200, 500, 800], SUPPLIERS)}
              unit={cost.requirement.requiredUnit}
              name={cost.product.canonicalName}
            />
          </article>

          <article className="si-l-bentoSame">
            <h3 className="si-l-h3">Tři názvy, jeden produkt.</h3>
            <p className="si-l-body">Shodu dokládá identifikátor, ne podobnost textu.</p>
            <div className="si-l-same" data-ui>
              <ul>
                {same.offers.map((offer) => (
                  <li key={offer.line.id}>
                    <code>{offer.line.originalDescription}</code>
                    <small>{METHOD[offer.line.match.matchMethod]}</small>
                  </li>
                ))}
              </ul>
              <p className="si-l-sameResult">
                <strong>{same.product.canonicalName}</strong>
                <small className="tabular">EAN {same.product.ean}</small>
              </p>
            </div>
          </article>

          <article className="si-l-bentoReview">
            <h3 className="si-l-h3">Poslední slovo máte vy.</h3>
            <p className="si-l-body">Ověřené, nejisté i chybějící je vidět na první pohled. Rozhodněte a sledujte, co se změní.</p>
            <ReviewDemo
              scenarios={reviewScenarios(workspace, "jistic-b16", "o-voltana-1-jistic-b16", SUPPLIERS)}
              name={review.product.canonicalName}
              unit={review.requirement.requiredUnit}
            />
          </article>
        </div>
      </div>
    </section>
  );
}
