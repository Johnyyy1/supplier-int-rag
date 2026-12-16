// Synthetic procurement case shared by all three concepts. Amounts are integers in haléře.
// The allocation below is computed, not typed in: a brute-force search over the same model as
// src/lib/procurement (single award per line, delivery fee unless goods ≥ threshold, MOV, supplier limit).

export const request = {
  project: "Rekonstrukce kanceláří Brno · 2. NP",
  name: "Elektroinstalace — 1. etapa",
  version: 4,
  currency: "CZK",
  basis: "bez DPH",
  maxSuppliers: 3,
  date: "16. 12. 2026",
  hash: "c41f09e2",
};

export const suppliers = [
  { id: "elk", name: "Elkoma Distribuce", short: "Elkoma", delivery: 59000, freeOver: 4000000, mov: 0, current: true },
  { id: "kab", name: "Kabel Tech Morava", short: "Kabel Tech", delivery: 45000, freeOver: 1500000, mov: 500000 },
  { id: "vol", name: "Voltara CZ", short: "Voltara", delivery: null, freeOver: null, mov: 0 }, // delivery fee not stated
  { id: "lum", name: "Lumen Praha", short: "Lumen", delivery: 99000, freeOver: 6000000, mov: 0 },
];

// price: unit price in haléře; ex: exclusion reason (offer exists but is not eligible).
export const lines = [
  { id: 1, name: "Kabel CYKY-J 3×2,5", code: "CYKY-J 3x2.5", qty: 500, unit: "m", p: { elk: 1890, kab: 1640, vol: 1720 } },
  { id: 2, name: "Kabel CYKY-J 5×2,5", code: "CYKY-J 5x2.5", qty: 200, unit: "m", p: { elk: 3150, kab: 2780, vol: 2990 } },
  { id: 3, name: "Krabice přístrojová KU 68", code: "KU 68-1902", qty: 240, unit: "ks", p: { elk: 620, vol: 510 } },
  { id: 4, name: "Zásuvka 230 V, řada Aria, bílá", code: "ARIA-Z-W", qty: 120, unit: "ks", p: { elk: 14200, vol: 11850 } },
  { id: 5, name: "Vypínač řazení 1, řada Aria", code: "ARIA-V1-W", qty: 60, unit: "ks", p: { elk: 12800, vol: 10900 } },
  { id: 6, name: "Jistič B16/1, 6 kA", code: "B16-1-6", qty: 48, unit: "ks", p: { elk: 9600, vol: 8440, lum: 11200 } },
  { id: 7, name: "Proudový chránič 40/4/0,03 typ A", code: "FI-40-4-A", qty: 6, unit: "ks", p: { elk: 118000 }, ex: { vol: { price: 109500, reason: "Typ A není v nabídce ověřen" } } },
  { id: 8, name: "LED panel 600×600, 36 W, 4000 K", code: "LP-6060-36", qty: 84, unit: "ks", p: { elk: 129000, vol: 124000, lum: 108500 } },
];

export const lineTotal = (l, s) => l.qty * l.p[s];

/** Exact search. `unknownAsZero` gives the optimistic lower bound; otherwise unknown terms are ineligible. */
export function solve({ maxSuppliers = request.maxSuppliers, only = null, unknownAsZero = false } = {}) {
  const usable = (s) => (!only || only.includes(s.id)) && (unknownAsZero || s.delivery !== null);
  const options = lines.map((l) => suppliers.filter((s) => usable(s) && l.p[s.id] != null).map((s) => s.id));
  let best = null;
  const pick = [];
  (function walk(i) {
    if (i === lines.length) {
      const used = [...new Set(pick)];
      if (used.length > maxSuppliers) return;
      let total = 0;
      const per = {};
      for (const id of used) {
        const s = suppliers.find((x) => x.id === id);
        const goods = lines.reduce((a, l, k) => a + (pick[k] === id ? lineTotal(l, id) : 0), 0);
        if (goods < s.mov) return;
        const fee = s.delivery === null ? 0 : goods >= s.freeOver ? 0 : s.delivery;
        per[id] = { goods, fee, lines: pick.filter((x) => x === id).length, unknownFee: s.delivery === null };
        total += goods + fee;
      }
      if (!best || total < best.total) best = { total, pick: [...pick], per };
      return;
    }
    for (const o of options[i]) { pick[i] = o; walk(i + 1); }
  })(0);
  return best;
}

export const verified = solve();
export const conditional = solve({ unknownAsZero: true });
export const single = solve({ maxSuppliers: 1 });
export const two = solve({ maxSuppliers: 2 });
export const baseline = single.total; // cheapest complete single-supplier offer
export const savings = baseline - verified.total;
export const reversal = verified.total - conditional.total; // Voltara's fee above this flips the ranking

export const scenarios = [
  { id: "verified", label: "Nejnižší ověřená", note: `nejvýše ${request.maxSuppliers} dodavatelé`, r: verified, status: "Optimální" },
  { id: "conditional", label: "Nejnižší podmíněně", note: "doprava Voltara neznámá", r: conditional, status: "Podmíněné" },
  { id: "two", label: "Nejvýše 2 dodavatelé", note: "méně objednávek", r: two, status: "Optimální" },
  { id: "single", label: "Jeden dodavatel", note: "výchozí srovnání", r: single, status: "Optimální" },
];

const nf = new Intl.NumberFormat("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nf0 = new Intl.NumberFormat("cs-CZ", { maximumFractionDigits: 0 });
export const kc = (h) => `${nf.format(h / 100)} Kč`;
export const num = (h) => nf.format(h / 100);
export const kc0 = (h) => `${nf0.format(Math.round(h / 100))} Kč`;
export const pct = (a, b) => `${new Intl.NumberFormat("cs-CZ", { maximumFractionDigits: 1 }).format((a / b) * 100)} %`;

// Self-check: the hand-reasoned optimum (Kabel Tech for cables, Lumen for panels, Elkoma for the rest).
console.assert(verified.total === 14383600, "verified optimum", verified.total);
console.assert(baseline === 16200600, "baseline", baseline);
