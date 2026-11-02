"use client";

import { useRef, useState } from "react";
import { ArrowDown } from "lucide-react";
import { RowStatusLabel } from "@/components/status";
import { Button } from "@/components/ui/button";
import { OfferStateLabel } from "@/components/workspace/offer-state";
import { formatPrice } from "@/lib/format";
import type { reviewScenarios, ReviewChoice } from "@/lib/landing-demo";

export function ReviewDemo({ scenarios, name, unit }: { scenarios: ReturnType<typeof reviewScenarios>; name: string; unit: string }) {
  const [choice, setChoice] = useState<ReviewChoice>("pending");
  const { offers, status } = scenarios[choice];
  const actions = useRef<HTMLDivElement>(null);

  // The pressed button unmounts: keep keyboard focus inside the decision area.
  const decide = (next: ReviewChoice) => {
    setChoice(next);
    requestAnimationFrame(() => actions.current?.querySelector("button")?.focus());
  };

  return (
    <div className="si-l-review" data-ui>
      <div className="si-l-reviewHead">
        <p>{name}</p>
        <RowStatusLabel status={status} />
      </div>
      <ul>
        {offers.map((offer) => (
          <li key={offer.supplier}>
            <span className="si-l-reviewName">{offer.supplier}</span>
            <OfferStateLabel state={offer.state} />
            <span className={offer.unitPrice === null ? "si-l-reviewPrice si-l-unknown tabular" : "si-l-reviewPrice tabular"} data-best={offer.isBest ? "" : undefined}>
              {offer.isBest && <ArrowDown size={12} strokeWidth={2.5} aria-hidden="true" />}
              {offer.state === "rejected"
                ? "—"
                : offer.unitPrice === null
                  ? offer.sourceText
                  : `${formatPrice(offer.unitPrice)} Kč/${unit}`}
            </span>
          </li>
        ))}
      </ul>
      <div ref={actions} className="si-l-reviewActions">
        {choice === "pending" ? (
          <>
            <p>Je Voltana „Jistič 16A 1P char. B“ stejný výrobek?</p>
            <div>
              <Button size="sm" onClick={() => decide("confirmed")}>Potvrdit shodu</Button>
              <Button size="sm" variant="outline" onClick={() => decide("rejected")}>Zamítnout</Button>
            </div>
          </>
        ) : (
          <>
            <p role="status">{choice === "confirmed" ? "Shoda potvrzena a nejnižší cena se přepočítala." : "Shoda zamítnuta. Nabídka je mimo srovnání."}</p>
            <div><Button size="sm" variant="outline" onClick={() => decide("pending")}>Vrátit</Button></div>
          </>
        )}
      </div>
    </div>
  );
}
