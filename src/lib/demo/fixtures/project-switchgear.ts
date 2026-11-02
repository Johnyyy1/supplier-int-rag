import type { ProjectWorkspace } from "../../domain/types";
import { byEan, byMpn, document, line, offer, probable, product, requirement, WORKSPACE_ID } from "./builders.ts";
import { suppliers } from "./suppliers.ts";

const P = "rozvadece-sklad-brno";

const rozvadec = product("rozvadec-36", "Rozváděč zapuštěný, 36 modulů", "Rozvora", "RZ-RZP-36", "8590000400051", "ks", { Moduly: "36", Montáž: "pod omítku" });
const c16 = product("jistic-c16-3", "Jistič C16/3, 10 kA", "Elmont", "EM-LS10-C16-3", "8590000200062", "ks", { Charakteristika: "C", Proud: "16 A", Póly: "3", Vypínací: "10 kA" });
const c25 = product("jistic-c25-3", "Jistič C25/3, 10 kA", "Elmont", "EM-LS10-C25-3", "8590000200079", "ks", { Charakteristika: "C", Proud: "25 A", Póly: "3", Vypínací: "10 kA" });
const rcd25 = product("chranic-25", "Proudový chránič 25/2/0,03 A, typ A", "Elmont", "EM-RC-25-2-003-A", "8590000200086", "ks", { Proud: "25 A", Póly: "2", Citlivost: "30 mA", Typ: "A" });
const rcd63 = product("chranic-63", "Proudový chránič 63/4/0,3 A, typ A", "Elmont", "EM-RC-63-4-03-A", "8590000200093", "ks", { Proud: "63 A", Póly: "4", Citlivost: "300 mA", Typ: "A" });
const spd = product("spd-t1t2", "Svodič přepětí T1+T2, 3+N", "Elmont", "EM-SPD-T12-3N", "8590000200109", "ks", { Třída: "T1+T2", Provedení: "3+N" });
const din = product("din-35", "Lišta DIN 35 mm", "Rozvora", "RZ-DIN-35", "8590000400068", "m", { Šířka: "35 mm" });
const vypinac = product("vypinac-63", "Hlavní vypínač 63 A, 3pólový", "Elmont", "EM-HV-63-3", "8590000200116", "ks", { Proud: "63 A", Póly: "3" });
const stykac = product("stykac-25", "Stykač instalační 25 A, 4 NO", "Elmont", "EM-ST-25-4NO", "8590000200123", "ks", { Proud: "25 A", Kontakty: "4 NO" });
const pe = product("svorkovnice-pe", "Svorkovnice PE, 12 pozic", "Spínex", "SX-SVN-PE12", null, "ks", { Pozice: "12" });

const products = [rozvadec, c16, c25, rcd25, rcd63, spd, din, vypinac, stykac, pe];
const [rRoz, rC16, rC25, rR25, rR63, rSpd, rDin, rVyp, rSty, rPe] = [
  requirement(P, rozvadec, 4),
  requirement(P, c16, 40),
  requirement(P, c25, 24),
  requirement(P, rcd25, 18),
  requirement(P, rcd63, 6),
  requirement(P, spd, 4),
  requirement(P, din, 40),
  requirement(P, vypinac, 8),
  requirement(P, stykac, 12),
  requirement(P, pe, 16),
];

const docV = document("d-voltana-2", P, "voltana", "Voltana_nabidka_NA-2026-1092.pdf", "pdf", "2026-10-22");
const docI = document("d-instaro-2", P, "instaro", "Instaro_rozvadece_rijen.xlsx", "xlsx", "2026-10-22");
const docE = document("d-elvarna-1", P, "elvarna", "Elvarna_jisteni_2026.xlsx", "xlsx", "2026-10-23", "needs_review", "U 1 položky nelze ověřit výrobce.");
const docScan = document("d-elvarna-2", P, "elvarna", "Elvarna_podminky_sken.pdf", "pdf", "2026-10-23", "failed", "Soubor je skenovaný bez textové vrstvy. OCR zatím není podporováno. Nahrajte PDF s textem, nebo podmínky XLSX.");

const offerV = offer("o-voltana-2", P, "voltana", docV.id, "2026-10-10", "2026-11-20", { status: "unknown" }, null);
const offerI = offer("o-instaro-2", P, "instaro", docI.id, "2026-10-15", "2026-12-15", {
  status: "known",
  description: "Doprava 650 Kč na objednávku",
  evidence: {
    fieldName: "Doprava",
    sourceLocator: { kind: "xlsx", sheet: "Ceník", cell: "B3" },
    originalValue: "Doprava 650,- /obj.",
    extractedValue: "650 Kč na objednávku",
  },
}, "Splatnost 21 dní");
const offerE = offer("o-elvarna-1", P, "elvarna", docE.id, "2026-10-01", "2026-11-30", { status: "unknown" }, null);

const V = { offer: offerV, document: docV };
const I = { offer: offerI, document: docI };
const E = { offer: offerE, document: docE, sheet: "Jištění" };

const offerLines = [
  line(V, { req: rRoz, description: "Rozváděč pod omítku 36M", sku: "RZ-RZP-36", unit: "ks", pack: 1, price: 1890, lead: 10, match: byMpn(), row: 4 }),
  line(I, { req: rRoz, description: "Rozváděč RZP 36 mod.", sku: "RZ-RZP-36", unit: "ks", pack: 1, price: 1945, lead: 7, match: byMpn(), row: 11 }),

  line(V, { req: rC16, description: "Jistič C16/3 10 kA", sku: "EM-LS10-C16-3", unit: "ks", pack: 1, price: 438, lead: 6, match: byMpn(), row: 8 }),
  line(I, { req: rC16, description: "Jistič C16/3, 10kA", sku: "EM-LS10-C16-3", unit: "ks", pack: 1, price: 452, lead: 3, match: byMpn(), row: 18 }),
  line(E, { req: rC16, description: "Jistič 16A 3P C 10kA", sku: "8590000200062", unit: "ks", pack: 1, price: 429, moq: 50, lead: 4, match: byEan(), row: 6 }),

  line(V, { req: rC25, description: "Jistič C25/3 10 kA", sku: "EM-LS10-C25-3", unit: "ks", pack: 1, price: 461, lead: 6, match: byMpn(), row: 9 }),
  line(I, { req: rC25, description: "Jistič C25/3, 10kA", sku: "EM-LS10-C25-3", unit: "ks", pack: 1, price: 474, lead: 3, match: byMpn(), row: 19 }),
  line(E, { req: rC25, description: "Jistič 25A 3P C 10kA", sku: "8590000200079", unit: "ks", pack: 1, price: 467, lead: 4, match: byEan(), row: 7 }),

  line(V, { req: rR25, description: "Chránič 25/2/0,03 typ A", sku: "EM-RC-25-2-003-A", unit: "ks", pack: 1, price: 512, lead: 6, match: byMpn(), row: 12 }),
  line(E, { req: rR25, description: "Proudový chránič 25A 2P 30mA", unit: "ks", pack: 1, price: 488, lead: 4, match: probable("Proud, póly a citlivost odpovídají. Typ chrániče ani výrobce nabídka neuvádí.", ["Proud 25 A", "2 póly", "Citlivost 30 mA"], ["Typ (AC/A) není uveden", "Výrobce není uveden"]), row: 10 }),

  line(V, { req: rR63, description: "Chránič 63/4/0,3 typ A", sku: "EM-RC-63-4-03-A", unit: "ks", pack: 1, price: 1385, lead: 8, match: byMpn(), row: 13 }),
  line(I, { req: rR63, description: "Proud. chránič 63/4/0,3 A", sku: "EM-RC-63-4-03-A", unit: "ks", pack: 1, price: 1410, lead: 5, match: byMpn(), row: 23 }),
  line(E, { req: rR63, description: "Chránič 63A 4P 300mA typ A", sku: "8590000200093", unit: "ks", pack: 1, price: null, priceText: "na dotaz", lead: 7, match: byEan(), row: 11 }),

  line(V, { req: rSpd, description: "Svodič přepětí T1+T2 3+N", sku: "EM-SPD-T12-3N", unit: "ks", pack: 1, price: 4120, lead: 12, match: byMpn(), row: 15 }),
  line(I, { req: rSpd, description: "SPD T1+T2 3+N", sku: "EM-SPD-T12-3N", unit: "ks", pack: 1, price: 4285, lead: 6, match: byMpn(), row: 26 }),

  line(V, { req: rDin, description: "DIN lišta 35 mm, kus 2 m", sku: "RZ-DIN-35", unit: "ks", pack: 2, price: 128, lead: 5, match: byMpn(), row: 18 }),
  line(I, { req: rDin, description: "Lišta DIN 35", sku: "RZ-DIN-35", unit: "kg", pack: null, price: 142, lead: 3, match: byMpn(), row: 30 }),

  line(V, { req: rVyp, description: "Hlavní vypínač 63A 3P", sku: "EM-HV-63-3", unit: "ks", pack: 1, price: 695, lead: 6, match: byMpn(), row: 20 }),
  line(I, { req: rVyp, description: "Vypínač hlavní 63A, 3pól", sku: "EM-HV-63-3", unit: "ks", pack: 1, price: 712, lead: 3, match: byMpn(), row: 33 }),
  line(E, { req: rVyp, description: "Hlavní vypínač 63A 3P", sku: "8590000200116", unit: "ks", pack: 1, price: 684, lead: 4, match: byEan(), row: 15 }),

  line(V, { req: rSty, description: "Stykač 25 A 4 NO", sku: "EM-ST-25-4NO", unit: "ks", pack: 1, price: 742, lead: 9, match: byMpn(), row: 22 }),
  line(E, { req: rSty, description: "Stykač instalační 25A", unit: "ks", pack: 1, price: 705, lead: 5, match: probable("Proud a typ odpovídají. Uspořádání kontaktů nabídka neuvádí.", ["Proud 25 A", "Instalační stykač"], ["Kontakty nejsou uvedeny"]), row: 18 }),

  line(I, { req: rPe, description: "Svorkovnice PE 12 poz.", sku: "SX-SVN-PE12", unit: "ks", pack: 1, price: 148, lead: 3, match: byMpn(), row: 37 }),
  line(E, { req: rPe, description: "Svorkovnice PE 12", sku: "SX-SVN-PE12", unit: "ks", pack: 1, price: 139, moq: 20, lead: 4, match: byMpn(), row: 21 }),
];

export const switchgearProject: ProjectWorkspace = {
  project: {
    id: P,
    workspaceId: WORKSPACE_ID,
    name: "Rozvaděče a jištění — sklad Brno",
    description: "Doplnění skladu rozvaděčů, chráničů a přepěťových ochran.",
    baseCurrency: "CZK",
    status: "needs_review",
    createdAt: "2026-10-19",
    updatedAt: "2026-10-29",
    analysisDate: "2026-11-02",
  },
  suppliers: [suppliers.voltana, suppliers.instaro, suppliers.elvarna],
  documents: [docV, docI, docE, docScan],
  products,
  requirements: [rRoz, rC16, rC25, rR25, rR63, rSpd, rDin, rVyp, rSty, rPe],
  offers: [offerV, offerI, offerE],
  offerLines,
};
