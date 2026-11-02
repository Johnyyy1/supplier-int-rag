import type { ProjectWorkspace } from "../../domain/types";
import { byEan, byMpn, document, line, offer, probable, product, requirement, reviewed, WORKSPACE_ID } from "./builders.ts";
import { suppliers } from "./suppliers.ts";

const P = "led-osvetleni-hala";

const highbay = product("led-highbay", "LED svítidlo průmyslové 150 W, 4000 K", "Lumora", "LM-HB-150-40", "8590000500010", "ks", { Příkon: "150 W", Teplota: "4000 K", Krytí: "IP65" });
const panel = product("led-panel", "LED panel 600×600, 36 W, 4000 K", "Lumora", "LM-PN-6060-36", "8590000500027", "ks", { Rozměr: "600×600 mm", Příkon: "36 W", Teplota: "4000 K" });
const nouzove = product("nouzove-3h", "Nouzové svítidlo LED, 3 h", "Lumora", "LM-NS-3H", "8590000500034", "ks", { Autonomie: "3 h" });
const prachotesne = product("prachotesne", "Prachotěsné svítidlo LED 1500 mm, 40 W", "Lumora", "LM-PT-1500-40", "8590000500041", "ks", { Délka: "1500 mm", Příkon: "40 W", Krytí: "IP65" });
const cidlo = product("pohybove", "Pohybové čidlo stropní 360°", "Spínex", "SX-PIR-360", "8590000300030", "ks", { Záběr: "360°" });
const dali = product("dali", "Ovladač DALI, 16 skupin", "Lumora", "LM-DALI-16", "8590000500058", "ks", { Skupiny: "16" });
const cyky = product("cyky-3x15-hala", "Kabel CYKY-J 3×1,5", "Kabelia", "KB-CYKYJ-3X15", "8590000100015", "m", { Průřez: "3×1,5 mm²", Provedení: "J (se žlutozeleným)" });
const zavesy = product("zavesy", "Závěs lankový 2 m, sada 2 ks", "Lumora", "LM-ZV-2M", null, "ks", { Délka: "2 m" });

const products = [highbay, panel, nouzove, prachotesne, cidlo, dali, cyky, zavesy];
const [rHb, rPa, rNo, rPr, rCi, rDa, rCy, rZa] = [
  requirement(P, highbay, 64),
  requirement(P, panel, 36),
  requirement(P, nouzove, 18),
  requirement(P, prachotesne, 24),
  requirement(P, cidlo, 14),
  requirement(P, dali, 2),
  requirement(P, cyky, 600),
  requirement(P, zavesy, 64),
];

const docS = document("d-severka-3", P, "severka", "Severka_LED_haly_2026.xlsx", "xlsx", "2026-10-06");
const docE = document("d-elvarna-3", P, "elvarna", "Elvarna_osvetleni_nabidka.xlsx", "xlsx", "2026-10-06");
const docK = document("d-kabelmont-3", P, "kabelmont", "kabelmont_led_2026-10.csv", "csv", "2026-10-07");

const offerS = offer("o-severka-3", P, "severka", docS.id, "2026-10-01", "2026-12-31", {
  status: "known",
  description: "Doprava zdarma nad 25 000 Kč bez DPH",
  evidence: {
    fieldName: "Doprava",
    sourceLocator: { kind: "xlsx", sheet: "Podmínky", cell: "B7" },
    originalValue: "Nad 25 000 Kč bez DPH doprava zdarma",
    extractedValue: "Zdarma od 25 000 Kč",
  },
}, "Splatnost 30 dní");
const offerE = offer("o-elvarna-3", P, "elvarna", docE.id, "2026-10-01", "2026-11-30", {
  status: "known",
  description: "Paletová přeprava 1 480 Kč",
  evidence: {
    fieldName: "Doprava",
    sourceLocator: { kind: "xlsx", sheet: "Podmínky", cell: "C4" },
    originalValue: "Paleta 1480,- Kč",
    extractedValue: "1 480 Kč za paletu",
  },
}, "Splatnost 30 dní");
const offerK = offer("o-kabelmont-3", P, "kabelmont", docK.id, "2026-10-01", "2026-11-30", {
  status: "known",
  description: "Paušál 1 250 Kč na objednávku",
  evidence: {
    fieldName: "Doprava",
    sourceLocator: { kind: "csv", row: 2, column: "doprava" },
    originalValue: "pausal 1250 Kc/obj.",
    extractedValue: "1 250 Kč na objednávku",
  },
}, "Splatnost 14 dní");

const S = { offer: offerS, document: docS, sheet: "LED" };
const E = { offer: offerE, document: docE, sheet: "Nabídka" };
const K = { offer: offerK, document: docK };

const confirmedPanel = reviewed(
  probable("Rozměr, příkon a teplota světla odpovídají. Kód dodavatele nebyl v katalogu výrobce dohledán.", ["600×600 mm", "36 W", "4000 K"], ["Kód dodavatele se liší od označení výrobce"]),
  "confirmed",
  "2026-10-14",
);

const offerLines = [
  line(S, { req: rHb, description: "LED highbay 150W 4000K IP65", sku: "LM-HB-150-40", unit: "ks", pack: 1, price: 2480, lead: 10, match: byMpn(), row: 6 }),
  line(E, { req: rHb, description: "Svítidlo průmyslové LED 150W/840", sku: "8590000500010", unit: "ks", pack: 1, price: 2395, lead: 14, match: byEan(), row: 5 }),

  line(S, { req: rPa, description: "LED panel 60x60 36W 4000K", sku: "LM-PN-6060-36", unit: "ks", pack: 1, price: 612, lead: 7, match: byMpn(), row: 9 }),
  line(E, { req: rPa, description: "Panel LED 600x600 36W/840", sku: "EL-PN-3640", unit: "ks", pack: 1, price: 589, lead: 10, match: confirmedPanel, row: 8 }),
  line(K, { req: rPa, description: "LED PANEL 600X600 36W 4000K", sku: "8590000500027", unit: "ks", pack: 1, price: 627, lead: 6, match: byEan(), row: 4 }),

  line(S, { req: rNo, description: "Nouzové svítidlo LED 3h", sku: "LM-NS-3H", unit: "ks", pack: 1, price: 845, lead: 7, match: byMpn(), row: 12 }),
  line(E, { req: rNo, description: "Nouzovka LED 3 h", sku: "8590000500034", unit: "ks", pack: 1, price: 869, lead: 10, match: byEan(), row: 11 }),

  line(S, { req: rPr, description: "Prachotěsné LED 150 cm 40W", sku: "LM-PT-1500-40", unit: "ks", pack: 1, price: 734, lead: 7, match: byMpn(), row: 15 }),
  line(E, { req: rPr, description: "Svítidlo prachotěsné LED 1500/40W", sku: "8590000500041", unit: "ks", pack: 1, price: 718, lead: 12, match: byEan(), row: 14 }),
  line(K, { req: rPr, description: "PRACHOTESNE LED 1500MM 40W", sku: "8590000500041", unit: "ks", pack: 1, price: 752, lead: 6, match: byEan(), row: 9 }),

  line(S, { req: rCi, description: "Čidlo pohybu 360° strop", sku: "SX-PIR-360", unit: "ks", pack: 1, price: 386, lead: 5, match: byMpn(), row: 20 }),
  line(K, { req: rCi, description: "CIDLO POHYBOVE 360", sku: "8590000300030", unit: "ks", pack: 1, price: 372, lead: 4, match: byEan(), row: 15 }),

  line(S, { req: rDa, description: "Ovladač DALI 16 sk.", sku: "LM-DALI-16", unit: "ks", pack: 1, price: 6240, lead: 14, match: byMpn(), row: 24 }),
  line(E, { req: rDa, description: "DALI ovladač 16 skupin", sku: "8590000500058", unit: "ks", pack: 1, price: 6390, lead: 18, match: byEan(), row: 22 }),

  line(S, { req: rCy, description: "Kabel CYKY-J 3x1,5 (buben 500 m)", sku: "SE-44021", unit: "bal", pack: 500, price: 8950, lead: 3, match: byEan(), row: 30 }),
  line(K, { req: rCy, description: "KAB CYKY-J 3x1.5", sku: "8590000100015", unit: "m", pack: 1, price: 18.4, moq: 100, lead: 2, match: byEan(), row: 20 }),

  line(S, { req: rZa, description: "Závěs lankový 2 m (sada 2 ks)", sku: "LM-ZV-2M", unit: "sada", pack: 1, price: 96, lead: 7, match: byMpn(), row: 33 }),
  line(E, { req: rZa, description: "Závěs lanko 2 m, sada", sku: "LM-ZV-2M", unit: "sada", pack: 1, price: 92, lead: 10, match: byMpn(), row: 30 }),
];

export const lightingProject: ProjectWorkspace = {
  project: {
    id: P,
    workspaceId: WORKSPACE_ID,
    name: "LED osvětlení haly Ostrava",
    description: "Průmyslová a nouzová svítidla pro novou skladovou halu.",
    baseCurrency: "CZK",
    status: "completed",
    createdAt: "2026-10-05",
    updatedAt: "2026-10-16",
    analysisDate: "2026-10-16",
  },
  suppliers: [suppliers.severka, suppliers.elvarna, suppliers.kabelmont],
  documents: [docS, docE, docK],
  products,
  requirements: [rHb, rPa, rNo, rPr, rCi, rDa, rCy, rZa],
  offers: [offerS, offerE, offerK],
  offerLines,
};
