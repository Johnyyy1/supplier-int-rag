import type { ProjectWorkspace } from "../../domain/types";
import { alternative, byEan, byMpn, document, line, offer, probable, product, requirement, WORKSPACE_ID } from "./builders.ts";
import { suppliers } from "./suppliers.ts";

const P = "nakup-listopad-2026";

const cyky315 = product("cyky-3x15", "Kabel CYKY-J 3×1,5", "Kabelia", "KB-CYKYJ-3X15", "8590000100015", "m", { Průřez: "3×1,5 mm²", Provedení: "J (se žlutozeleným)" });
const cyky325 = product("cyky-3x25", "Kabel CYKY-J 3×2,5", "Kabelia", "KB-CYKYJ-3X25", "8590000100022", "m", { Průřez: "3×2,5 mm²", Provedení: "J (se žlutozeleným)" });
const cyky525 = product("cyky-5x25", "Kabel CYKY-J 5×2,5", "Kabelia", "KB-CYKYJ-5X25", "8590000100039", "m", { Průřez: "5×2,5 mm²", Provedení: "J (se žlutozeleným)" });
const cya6 = product("cya-6", "Vodič CYA 6 zelenožlutý", "Kabelia", "KB-CYA-6-ZZ", "8590000100046", "m", { Průřez: "6 mm²", Barva: "zelenožlutá" });
const b16 = product("jistic-b16", "Jistič B16/1, 6 kA", "Elmont", "EM-LS6-B16-1", "8590000200017", "ks", { Charakteristika: "B", Proud: "16 A", Póly: "1", Vypínací: "6 kA" });
const b10 = product("jistic-b10", "Jistič B10/1, 6 kA", "Elmont", "EM-LS6-B10-1", "8590000200024", "ks", { Charakteristika: "B", Proud: "10 A", Póly: "1", Vypínací: "6 kA" });
const c32 = product("jistic-c32", "Jistič C32/3, 6 kA", "Elmont", "EM-LS6-C32-3", "8590000200031", "ks", { Charakteristika: "C", Proud: "32 A", Póly: "3", Vypínací: "6 kA" });
const rcd40 = product("chranic-40", "Proudový chránič 40/4/0,03 A, typ AC", "Elmont", "EM-RC-40-4-003-AC", "8590000200048", "ks", { Proud: "40 A", Póly: "4", Citlivost: "30 mA", Typ: "AC" });
const pflm = product("pflm-16", "Chránič s jističem 16/1N/B/0,03", "Elmont", "EM-RCBO-B16-003", "8590000200055", "ks", { Charakteristika: "B", Proud: "16 A", Citlivost: "30 mA" });
const zasuvka = product("zasuvka-bila", "Zásuvka jednonásobná 16 A, bílá", "Spínex", "SX-ZAS-16-B", "8590000300016", "ks", { Proud: "16 A", Barva: "bílá" });
const spinac = product("spinac-1", "Spínač řazení 1, bílý", "Spínex", "SX-SPI-R1-B", "8590000300023", "ks", { Řazení: "1", Barva: "bílá" });
const krabice = product("krabice-ku68", "Krabice přístrojová KU 68", "Rozvora", "RZ-KU68-1902", "8590000400013", "ks", { Průměr: "68 mm" });
const svorka = product("svorka-5", "Svorka krabicová 5×0,75–2,5 mm²", "Spínex", "SX-SVK-5-25", null, "ks", { Póly: "5", Průřez: "0,75–2,5 mm²" });
const trubka = product("trubka-20", "Trubka ohebná 2320, Ø 20 mm", "Rozvora", "RZ-TR-2320", "8590000400020", "m", { Průměr: "20 mm", Řada: "2320" });
const lista = product("lista-40", "Lišta vkládací LV 40×20", "Rozvora", "RZ-LV-40-20", "8590000400037", "m", { Rozměr: "40×20 mm" });
const rozvodnice = product("rozvodnice-24", "Rozvodnice na omítku, 24 modulů", "Rozvora", "RZ-RON-24", "8590000400044", "ks", { Moduly: "24", Montáž: "na omítku" });

const products = [cyky315, cyky325, cyky525, cya6, b16, b10, c32, rcd40, pflm, zasuvka, spinac, krabice, svorka, trubka, lista, rozvodnice];
const [r315, r325, r525, rCya, rB16, rB10, rC32, rRcd, rPflm, rZas, rSpi, rKra, rSvo, rTru, rLis, rRoz] = [
  requirement(P, cyky315, 1000),
  requirement(P, cyky325, 800),
  requirement(P, cyky525, 200),
  requirement(P, cya6, 300),
  requirement(P, b16, 120),
  requirement(P, b10, 80),
  requirement(P, c32, 20),
  requirement(P, rcd40, 15),
  requirement(P, pflm, 30),
  requirement(P, zasuvka, 200),
  requirement(P, spinac, 150),
  requirement(P, krabice, 500),
  requirement(P, svorka, 1000),
  requirement(P, trubka, 300),
  requirement(P, lista, 200),
  requirement(P, rozvodnice, 6),
];

const docS = document("d-severka-1", P, "severka", "Severka_cenik_listopad_2026.xlsx", "xlsx", "2026-10-30");
const docV = document("d-voltana-1", P, "voltana", "Voltana_nabidka_NA-2026-1184.pdf", "pdf", "2026-10-30", "needs_review", "U 2 položek chybí kód výrobku. Zkontrolujte návrhy shod.");
const docK = document("d-kabelmont-1", P, "kabelmont", "kabelmont_export_2026-10.csv", "csv", "2026-10-31", "needs_review", "U 1 položky je balení bez uvedeného počtu kusů.");
const docI = document("d-instaro-1", P, "instaro", "Instaro_cenik_Q3_2026.xlsx", "xlsx", "2026-10-31", "ready", "Platnost nabídky skončila 30. 9. 2026.");

const offerS = offer("o-severka-1", P, "severka", docS.id, "2026-10-01", "2026-12-31", {
  status: "known",
  description: "Doprava 890 Kč, nad 25 000 Kč bez DPH zdarma",
  evidence: {
    fieldName: "Doprava",
    sourceLocator: { kind: "xlsx", sheet: "Podmínky", cell: "B7" },
    originalValue: "Doprava 890 Kč / nad 25 000 Kč bez DPH zdarma",
    extractedValue: "890 Kč, zdarma od 25 000 Kč",
  },
}, "Splatnost 30 dní");
const offerV = offer("o-voltana-1", P, "voltana", docV.id, "2026-10-20", "2026-11-30", { status: "unknown" }, null);
const offerK = offer("o-kabelmont-1", P, "kabelmont", docK.id, "2026-10-15", "2026-11-30", {
  status: "known",
  description: "Paušál 1 250 Kč na objednávku",
  evidence: {
    fieldName: "Doprava",
    sourceLocator: { kind: "csv", row: 2, column: "doprava" },
    originalValue: "pausal 1250 Kc/obj.",
    extractedValue: "1 250 Kč na objednávku",
  },
}, "Splatnost 14 dní");
const offerI = offer("o-instaro-1", P, "instaro", docI.id, "2026-07-01", "2026-09-30", {
  status: "known",
  description: "Osobní odběr Brno zdarma, jinak dle dohody",
  evidence: {
    fieldName: "Doprava",
    sourceLocator: { kind: "xlsx", sheet: "Ceník", cell: "B3" },
    originalValue: "Os. odběr Brno zdarma, doprava dle dohody",
    extractedValue: "Osobní odběr zdarma, jinak neurčeno",
  },
}, "Splatnost 21 dní");

const S = { offer: offerS, document: docS };
const V = { offer: offerV, document: docV };
const K = { offer: offerK, document: docK };
const I = { offer: offerI, document: docI };

const offerLines = [
  line(S, { req: r315, description: "Kabel CYKY-J 3x1,5 (buben 500 m)", sku: "SE-44021", unit: "bal", pack: 500, price: 8950, lead: 3, match: byEan(), row: 12 }),
  line(V, { req: r315, description: "CYKY-J 3x1,5 kruh 100 m", sku: "KB-CYKYJ-3X15", unit: "kruh", pack: 100, price: 1765, lead: 5, match: byMpn(), row: 8 }),
  line(K, { req: r315, description: "KAB CYKY-J 3x1.5", sku: "8590000100015", unit: "m", pack: 1, price: 18.4, moq: 100, lead: 2, match: byEan(), row: 4 }),
  line(I, { req: r315, description: "Kabel CYKY 3Cx1,5", sku: "KB-CYKYJ-3X15", unit: "m", pack: 1, price: 21.5, tax: "incl_vat", lead: 4, match: byMpn(), row: 21 }),

  line(S, { req: r325, description: "Kabel CYKY-J 3x2,5 (kruh 100 m)", sku: "SE-44022", unit: "bal", pack: 100, price: 2980, lead: 3, match: byEan(), row: 13 }),
  line(V, { req: r325, description: "CYKY-J 3x2,5 kruh 100 m", sku: "KB-CYKYJ-3X25", unit: "kruh", pack: 100, price: 2900, lead: 5, match: byMpn(), row: 9 }),
  line(K, { req: r325, description: "KAB CYKY-J 3x2.5", sku: "8590000100022", unit: "m", pack: 1, price: 30.2, moq: 100, lead: 2, match: byEan(), row: 5 }),
  line(I, { req: r325, description: "Kabel CYKY 3Cx2,5 role 100 m", sku: "KB-CYKYJ-3X25", unit: "role", pack: 100, price: 3510, tax: "incl_vat", lead: 4, match: byMpn(), row: 22 }),

  line(S, { req: r525, description: "Kabel CYKY-J 5x2,5", sku: "SE-44031", unit: "m", pack: 1, price: 48.6, lead: 3, match: byEan(), row: 15 }),
  line(V, { req: r525, description: "CYKY-J 5x2,5 metráž", sku: "KB-CYKYJ-5X25", unit: "m", pack: 1, price: 47.2, lead: 5, match: byMpn(), row: 10 }),
  line(K, { req: r525, description: "KAB CYKY-J 5x2.5 (min. 500 m)", sku: "8590000100039", unit: "m", pack: 1, price: 46.1, moq: 500, lead: 2, match: byEan(), row: 6 }),

  line(S, { req: rCya, description: "Vodič CYA 6 ZŽ (kruh 100 m)", sku: "SE-44107", unit: "bal", pack: 100, price: 2410, lead: 3, match: byEan(), row: 18 }),
  line(V, { req: rCya, description: "CYA 6 žlutozelený, cívka", sku: "KB-CYA-6-ZZ", unit: "kg", pack: null, price: 268, lead: 5, match: byMpn(), row: 11 }),
  line(K, { req: rCya, description: "VODIC CYA 6 ZZ", sku: "8590000100046", unit: "m", pack: 1, price: 23.7, moq: 100, lead: 2, match: byEan(), row: 7 }),

  line(S, { req: rB16, description: "Jistič B16/1 6kA", sku: "SE-51016", unit: "ks", pack: 1, price: 84.5, lead: 2, match: byEan(), row: 31 }),
  line(V, { req: rB16, description: "Jistič 16A 1P char. B", unit: "ks", pack: 1, price: 78.9, match: probable("Proud, počet pólů a charakteristika odpovídají. Výrobce ani kód nabídka neuvádí, proto nejde o důkaz totožnosti.", ["Proud 16 A", "1 pól", "Charakteristika B"], ["Vypínací schopnost není uvedena", "Chybí výrobce a kód"]), row: 25 }),
  line(K, { req: rB16, description: "JISTIC B16/1 6KA", sku: "8590000200017", unit: "ks", pack: 1, price: null, priceText: "na dotaz", lead: 4, match: byEan(), row: 19 }),
  line(I, { req: rB16, description: "Jistič B16/1, 6 kA", sku: "EM-LS6-B16-1", unit: "ks", pack: 1, price: 108, tax: "incl_vat", lead: 3, match: byMpn(), row: 40 }),

  line(S, { req: rB10, description: "Jistič B10/1 6kA", sku: "SE-51010", unit: "ks", pack: 1, price: 83, lead: 2, match: byEan(), row: 30 }),
  line(V, { req: rB10, description: "Jistič B10/1 6 kA", sku: "EM-LS6-B10-1", unit: "ks", pack: 1, price: 79.5, lead: 6, match: byMpn(), row: 26 }),
  line(I, { req: rB10, description: "Jistič B10/1, 6 kA", sku: "EM-LS6-B10-1", unit: "ks", pack: 1, price: 105, tax: "incl_vat", lead: 3, match: byMpn(), row: 39 }),

  line(S, { req: rC32, description: "Jistič C32/3 6kA", sku: "SE-52032", unit: "ks", pack: 1, price: 412, lead: 3, match: byEan(), row: 36 }),
  line(V, { req: rC32, description: "Jistič C32/3 6 kA", sku: "EM-LS6-C32-3", unit: "ks", pack: 1, price: 398, moq: 30, lead: 8, match: byMpn(), row: 27 }),
  line(K, { req: rC32, description: "JISTIC C32/3 10KA", sku: "KM-3320", unit: "ks", pack: 1, price: 465, lead: 4, match: alternative("Liší se vypínací schopnost. Technicky může vyhovět, ale není totožný s požadovaným produktem.", ["Proud 32 A", "3 póly", "Charakteristika C"], ["Vypínací schopnost 10 kA místo 6 kA"]), row: 20 }),

  line(S, { req: rRcd, description: "Chránič 40/4/0,03 AC", sku: "SE-53040", unit: "ks", pack: 1, price: 789, lead: 3, match: byEan(), row: 41 }),
  line(V, { req: rRcd, description: "Proudový chránič 40A 4P 30mA", unit: "ks", pack: 1, price: 745, lead: 7, match: probable("Proud, póly a citlivost odpovídají. Typ chrániče nabídka neuvádí, a typy AC a A nejsou zaměnitelné.", ["Proud 40 A", "4 póly", "Citlivost 30 mA"], ["Typ (AC/A) není uveden"]), row: 28 }),
  line(I, { req: rRcd, description: "Proudový chránič 40/4/0,03 AC", sku: "EM-RC-40-4-003-AC", unit: "ks", pack: 1, price: 925, tax: "incl_vat", lead: 5, match: byMpn(), row: 44 }),

  line(S, { req: rPflm, description: "Chránič s jističem B16/1N/0,03", sku: "SE-53116", unit: "ks", pack: 1, price: 612, lead: 3, match: byEan(), row: 42 }),
  line(V, { req: rPflm, description: "RCBO 16/1N/B/0,03", sku: "EM-RCBO-B16-003", unit: "ks", pack: 1, price: 589, lead: 7, match: byMpn(), row: 29 }),
  line(K, { req: rPflm, description: "CHRANIC S JISTICEM B16 30MA", sku: "8590000200055", unit: "ks", pack: 1, price: 604, lead: 4, match: byEan(), row: 22 }),

  line(S, { req: rZas, description: "Zásuvka 16A bílá (bal. 10 ks)", sku: "SE-61001", unit: "bal", pack: 10, price: 642, lead: 2, match: byEan(), row: 55 }),
  line(V, { req: rZas, description: "Zásuvka jednonásobná 16 A bílá", sku: "SX-ZAS-16-B", unit: "ks", pack: 1, price: 61.5, lead: 5, match: byMpn(), row: 33 }),
  line(K, { req: rZas, description: "ZASUVKA 16A BILA", sku: "8590000300016", unit: "bal.", pack: null, price: 590, lead: 3, match: byEan(), row: 31 }),

  line(S, { req: rSpi, description: "Spínač č. 1 bílý", sku: "SE-61101", unit: "ks", pack: 1, price: 56, lead: 2, match: byEan(), row: 57 }),
  line(V, { req: rSpi, description: "Spínač řazení 1 bílý", sku: "SX-SPI-R1-B", unit: "ks", pack: 1, price: 54.4, lead: 5, match: byMpn(), row: 34 }),
  line(K, { req: rSpi, description: "SPINAC RAZ.1 BILY", sku: "8590000300023", unit: "ks", pack: 1, price: 57.3, lead: 3, match: byEan(), row: 32 }),
  line(I, { req: rSpi, description: "Spínač řaz. 1, bílý", sku: "SX-SPI-R1-B", unit: "ks", pack: 1, price: 68, tax: "incl_vat", lead: 4, match: byMpn(), row: 62 }),

  line(S, { req: rKra, description: "Krabice KU 68-1902 (bal. 50 ks)", sku: "SE-71068", unit: "bal", pack: 50, price: 318, lead: 2, match: byEan(), row: 70 }),
  line(V, { req: rKra, description: "Krabice KU 68 — balení 100 ks", sku: "RZ-KU68-1902", unit: "bal", pack: 100, price: 612, lead: 5, match: byMpn(), row: 41 }),
  line(K, { req: rKra, description: "KRABICE KU68-1902", sku: "8590000400013", unit: "ks", pack: 1, price: 6.6, moq: 100, lead: 3, match: byEan(), row: 40 }),

  line(S, { req: rSvo, description: "Svorka krabicová 5x2,5 (bal. 100 ks)", sku: "SX-SVK-5-25", unit: "bal", pack: 100, price: 612, lead: 2, match: byMpn(), row: 74 }),
  line(V, { req: rSvo, description: "Svorka 5pól. 2,5 mm²", sku: "SX-SVK-5-25", unit: "ks", pack: 1, price: null, priceText: "cena dle poptávky", lead: 5, match: byMpn(), row: 42 }),
  line(K, { req: rSvo, description: "SVORKA PUSH 5X0,75-2,5 (100KS)", sku: "KM-7755", unit: "bal", pack: 100, price: 584, lead: 3, match: probable("Počet pólů a rozsah průřezu odpovídají. Vlastní kód dodavatele se s označením výrobce nepodařilo propojit.", ["5 pólů", "0,75–2,5 mm²"], ["Výrobce není uveden", "Jiný kód produktu"], "fuzzy_text"), row: 43 }),

  line(S, { req: rTru, description: "Trubka 2320 Ø20 (role 50 m)", sku: "SE-72320", unit: "role", pack: 50, price: 465, lead: 2, match: byEan(), row: 78 }),
  line(V, { req: rTru, description: "Trubka ohebná 2320/20", sku: "RZ-TR-2320", unit: "m", pack: 1, price: 9.05, lead: 5, match: byMpn(), row: 45 }),
  line(K, { req: rTru, description: "TRUBKA 2320 D20", sku: "8590000400020", unit: "m", pack: 1, price: 9.6, lead: 3, match: byEan(), row: 46 }),

  line(S, { req: rLis, description: "Lišta LV 40x20 (kus 2 m)", sku: "SE-72440", unit: "ks", pack: 2, price: 84, lead: 3, match: byEan(), row: 80 }),
  line(V, { req: rLis, description: "Lišta vkládací 40×20", sku: "RZ-LV-40-20", unit: "ks", pack: null, price: 79, lead: 6, match: byMpn(), row: 46 }),

  line(V, { req: rRoz, description: "Rozvodnice nástěnná 18M", sku: "RZ-RON-18", unit: "ks", pack: 1, price: 640, lead: 10, match: alternative("Stejná řada výrobce, ale rozvodnice má méně modulů. Požadavek nesplňuje bez úpravy projektu.", ["Výrobce", "Montáž na omítku"], ["18 modulů místo 24"]), row: 52 }),
];

export const materialProject: ProjectWorkspace = {
  project: {
    id: P,
    workspaceId: WORKSPACE_ID,
    name: "Nákup elektroinstalačního materiálu — listopad 2026",
    description: "Kabely, jištění a instalační materiál pro listopadovou objednávku.",
    baseCurrency: "CZK",
    status: "needs_review",
    createdAt: "2026-10-28",
    updatedAt: "2026-11-02",
    analysisDate: "2026-11-02",
  },
  suppliers: [suppliers.severka, suppliers.voltana, suppliers.kabelmont, suppliers.instaro],
  documents: [docS, docV, docK, docI],
  products,
  requirements: [r315, r325, r525, rCya, rB16, rB10, rC32, rRcd, rPflm, rZas, rSpi, rKra, rSvo, rTru, rLis, rRoz],
  offers: [offerS, offerV, offerK, offerI],
  offerLines,
};
