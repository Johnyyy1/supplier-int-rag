"use client";

import { useState } from "react";
import { formatCzk, formatQuantity, formatWholeCzk } from "@/lib/format";
import type { CostOffer } from "@/lib/landing-demo";

interface Scenario {
  quantity: number;
  offers: CostOffer[];
}

function insight({ offers, quantity }: Scenario, unit: string) {
  const cheapestUnit = offers.find((offer) => offer.isLowestUnit) as CostOffer;
  const cheapestTotal = offers.find((offer) => offer.isLowestTotal) as CostOffer;
  if (cheapestUnit.supplier === cheapestTotal.supplier) {
    return `Při ${formatQuantity(quantity, unit)} je nejnižší cena za metr i nejnižší částka: ${cheapestTotal.supplier}.`;
  }
  const extra = cheapestUnit.orderQuantity - quantity;
  return `${cheapestUnit.supplier} má nejnižší cenu za metr, ale minimální odběr znamená ${formatQuantity(extra, unit)} navíc. Položka vyjde na ${formatWholeCzk(cheapestUnit.lineTotal)} místo ${formatWholeCzk(cheapestTotal.lineTotal)}.`;
}

export function CostExplorer({ scenarios, unit, name }: { scenarios: Scenario[]; unit: string; name: string }) {
  const [quantity, setQuantity] = useState(scenarios[0].quantity);
  const scenario = scenarios.find((item) => item.quantity === quantity) as Scenario;
  const widest = Math.max(...scenario.offers.map((offer) => offer.lineTotal));

  return (
    <div className="si-l-cost" data-ui>
      <div className="si-l-costHead">
        <p>{name}</p>
        <fieldset className="si-l-seg">
          <legend className="sr-only">Požadované množství</legend>
          {scenarios.map((item) => (
            <label key={item.quantity} data-active={item.quantity === quantity ? "" : undefined}>
              <input
                type="radio"
                name="cost-quantity"
                className="sr-only"
                checked={item.quantity === quantity}
                onChange={() => setQuantity(item.quantity)}
              />
              <span className="tabular">{formatQuantity(item.quantity, unit)}</span>
            </label>
          ))}
        </fieldset>
      </div>
      <ul className="si-l-costRows">
        {scenario.offers.map((offer) => (
          <li key={offer.supplier} data-best={offer.isLowestTotal ? "" : undefined}>
            <div className="si-l-costLine">
              <p className="si-l-costName">
                {offer.supplier}
                {offer.isLowestUnit && <small>nejnižší cena za {unit}</small>}
              </p>
              <p className="si-l-costTotal tabular">
                {offer.shipping === null && <small>alespoň </small>}
                {formatWholeCzk(offer.lineTotal)}
              </p>
            </div>
            <div className="si-l-costTrack" aria-hidden="true">
              <span style={{ transform: `scaleX(${offer.lineTotal / widest})` }} />
            </div>
            <p className="si-l-costMeta tabular">
              <span>{formatCzk(offer.unitPrice)}/{unit} × {formatQuantity(offer.orderQuantity, unit)}</span>
              {offer.moqRaisesQuantity && <span className="si-l-flag">MOQ {formatQuantity(offer.minimumOrderQuantity as number, unit)}</span>}
              <span className={offer.shipping === null ? "si-l-flag" : undefined}>{offer.shipping ?? "Doprava neuvedena"}</span>
            </p>
          </li>
        ))}
      </ul>
      <p className="si-l-costInsight" role="status">{insight(scenario, unit)}</p>
      <p className="si-l-costNote">Součty bez DPH a bez dopravy, která se v nabídkách účtuje za celou objednávku.</p>
    </div>
  );
}
