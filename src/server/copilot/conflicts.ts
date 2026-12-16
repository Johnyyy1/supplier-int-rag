import { TYPE_LABEL, type TermType } from "../../lib/commercial/terms.ts";
import type { Language } from "../../lib/copilot/types.ts";

/**
 * Server-written warnings for conflicting commercial evidence
 * (retrieval/documents.ts findConflicts). They do not depend on the model
 * mentioning the conflict, never turn a proposal into a confirmed term, and
 * quote both sources verbatim so a reviewer can decide.
 */

export interface PossibleConflict {
  kind: "approved" | "provisional" | "approved_vs_provisional";
  type: string;
  supplierName: string | null;
  terms: { status: string; value: string; quote: string }[];
}

const quote = (q: string, language: Language) => (language === "cs" ? `„${q.trim()}“` : `"${q.trim()}"`);

const T = {
  cs: {
    approved: (what: string, a: string, b: string) => `Rozpor – ${what}: schválené podmínky ${a} a ${b} si odporují. Hodnota se ve výpočtech nepoužije, dokud ji někdo neopraví.`,
    provisional: (what: string, a: string, b: string) => `Možný rozpor – ${what}: neověřené návrhy ${a} a ${b} si odporují. Žádný z nich není potvrzená podmínka a nepoužívá se ve výpočtech.`,
    mixed: (what: string, a: string, b: string) => `Možný rozpor – ${what}: schválená podmínka ${a} zůstává platná; neověřený návrh ${b} se od ní liší.`,
    review: "Rozporné obchodní podmínky musí posoudit člověk v kontrole dokumentu; zdroje jsou uvedeny výše.",
    label: (type: string) => TYPE_LABEL[type as TermType] ?? type,
  },
  en: {
    approved: (what: string, a: string, b: string) => `Conflict – ${what}: the approved terms ${a} and ${b} contradict each other. The value is not used in calculations until someone corrects it.`,
    provisional: (what: string, a: string, b: string) => `Possible conflict – ${what}: the unreviewed proposals ${a} and ${b} contradict each other. Neither is a confirmed term, and neither is used in calculations.`,
    mixed: (what: string, a: string, b: string) => `Possible conflict – ${what}: the approved term ${a} remains authoritative; the unreviewed proposal ${b} differs from it.`,
    review: "A person must review the conflicting commercial terms in the document review; the sources are listed above.",
    label: (type: string) => type.replaceAll("_", " "),
  },
};

export function conflictWarnings(possible: PossibleConflict[], language: Language) {
  const t = T[language];
  const conflicts = [...new Set(possible.flatMap((c) => {
    if (c.terms.length < 2) return [];
    const what = `${t.label(c.type)}${c.supplierName ? ` (${c.supplierName})` : ""}`;
    const [a, b] = c.terms.map((term) => quote(term.quote || term.value, language));
    return [c.kind === "approved" ? t.approved(what, a, b) : c.kind === "provisional" ? t.provisional(what, a, b) : t.mixed(what, a, b)];
  }))];
  return { conflicts, nextSteps: conflicts.length ? [t.review] : [] };
}
