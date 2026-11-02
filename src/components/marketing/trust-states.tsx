"use client";

import { useRef, useState } from "react";
import { ArrowUpRight, Check, CircleDashed, X } from "lucide-react";
import { Popover } from "radix-ui";

export function TrustStates() {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const restoringFocus = useRef(false);

  return (
    <figure className="si-review">
      <figcaption className="si-review-caption"><span>Detail produktové shody</span><span>Ilustrační příklad</span></figcaption>
      <div className="si-review-offer">
        <p className="si-review-label"><span>A</span> Dodavatel A</p>
        <p className="si-review-description">Jistič B16/1, <mark>6 kA</mark></p>
      </div>
      <div className="si-review-offer">
        <p className="si-review-label"><span>B</span> Dodavatel B</p>
        <p className="si-review-description">Jistič 16 A, 1P, char. B</p>
        <Popover.Root open={open} onOpenChange={setOpen}>
          <Popover.Trigger asChild>
            <button ref={trigger} className="si-review-missing" onFocus={(event) => {
              if (!restoringFocus.current && event.currentTarget.matches(":focus-visible")) setOpen(true);
            }}>
              <CircleDashed size={16} aria-hidden="true" /> Vypínací schopnost neuvedena <ArrowUpRight size={14} aria-hidden="true" />
            </button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content className="si-review-popover" side="top" align="start" sideOffset={10} collisionPadding={16}
              aria-labelledby="review-explanation-title" aria-describedby="review-explanation-text"
              onOpenAutoFocus={(event) => event.preventDefault()}
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                if (document.activeElement === document.body || document.activeElement === trigger.current || document.activeElement?.closest(".si-review-popover")) {
                  restoringFocus.current = true;
                  trigger.current?.focus();
                  restoringFocus.current = false;
                }
              }}>
              <div className="si-review-popoverHead"><span>Chybějící specifikace</span><Popover.Close aria-label="Zavřít vysvětlení"><X size={16} aria-hidden="true" /></Popover.Close></div>
              <h3 id="review-explanation-title">Je to také 6 kA?</h3>
              <p id="review-explanation-text">Dodavatel B vypínací schopnost neuvádí. Proud, počet pólů a charakteristika odpovídají, ale bez tohoto údaje nelze potvrdit, že jde o totožný produkt.</p>
              <p className="si-review-action">Před potvrzením shody ověřte údaj u dodavatele.</p>
              <Popover.Arrow width={12} height={6} />
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </div>
      <div className="si-review-specs" aria-label="Odpovídající parametry">
        <span><Check aria-hidden="true" />16 A</span><span><Check aria-hidden="true" />1 pól</span><span><Check aria-hidden="true" />Char. B</span><span className="si-review-gap">6 kA <span aria-label="nepotvrzeno">?</span></span>
      </div>
      <div className="si-review-verdict"><CircleDashed aria-hidden="true" /><div><strong>Vyžaduje ověření</strong><p>Podobný popis. Shodu potvrzujete vy.</p></div></div>
    </figure>
  );
}
