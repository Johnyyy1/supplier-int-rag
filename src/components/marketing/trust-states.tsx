"use client";

import { useState } from "react";
import { CircleCheck, CircleDashed, CircleHelp } from "lucide-react";
import { Tabs } from "radix-ui";
import { pointerFocus } from "./pointer-focus";

// Real lines from the demo project; "—" stands for a value the offer never stated.
const STATES = [
  {
    id: "verified",
    label: "Ověřeno",
    icon: CircleCheck,
    item: "Kabel CYKY-J 3×2,5 · Voltana",
    value: "29,00",
    unit: "Kč/m",
    text: "2 900 Kč ÷ 100 m. Zdroj: nabídka Voltana, strana 1, řádek 9.",
  },
  {
    id: "review",
    label: "Ke kontrole",
    icon: CircleDashed,
    item: "Jistič 16A 1P char. B · Voltana",
    value: "78,90",
    unit: "Kč/ks",
    text: "Proud a póly odpovídají, výrobce ani kód v nabídce chybí. Shodu potvrzujete vy.",
  },
  {
    id: "unknown",
    label: "Neznámé",
    icon: CircleHelp,
    item: "Doprava · Voltana",
    value: "—",
    unit: "Kč",
    text: "Nabídka dopravu neuvádí. Nepočítáme s nulou ani s odhadem.",
  },
];

export function TrustStates() {
  const [active, setActive] = useState(STATES[0].id);
  const index = STATES.findIndex((state) => state.id === active);

  return (
    <Tabs.Root value={active} onValueChange={setActive} className="si-l-trustStates">
      <Tabs.List aria-label="Stavy údaje" className="si-l-seg">
        <span className="si-l-segThumb" style={{ transform: `translateX(${index * 100}%)` }} aria-hidden="true" />
        {STATES.map(({ id, label, icon: Icon }) => (
          <Tabs.Trigger key={id} value={id} data-tone={id} {...pointerFocus}>
            <Icon aria-hidden="true" strokeWidth={2} />
            {label}
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      <div className="si-l-swap">
        {STATES.map(({ id, item, value, unit, text }) => (
          <Tabs.Content key={id} value={id} forceMount tabIndex={-1} className="si-l-swapPanel si-l-specimen" data-tone={id}>
            <p className="si-l-specimenItem">{item}</p>
            <p className="si-l-specimenValue tabular">
              {value === "—" ? <><span aria-hidden="true">—</span><span className="sr-only">Neuvedeno</span></> : value}
              <span>{unit}</span>
            </p>
            <p className="si-l-specimenText">{text}</p>
          </Tabs.Content>
        ))}
      </div>
    </Tabs.Root>
  );
}
