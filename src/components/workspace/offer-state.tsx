import {
  CircleCheck,
  CircleDashed,
  CircleHelp,
  CircleOff,
  CircleSlash,
  Clock,
  Repeat2,
  Scale,
  type LucideIcon,
} from "lucide-react";
import type { EvaluatedOffer, OfferState } from "@/lib/domain/comparison";
import { Status } from "@/components/status";
import { formatPrice, formatQuantity, formatWholeCzk } from "@/lib/format";

export const OFFER_STATE: Record<
  OfferState,
  { label: string; icon: LucideIcon; tone: "success" | "warning" | "danger" | "neutral" }
> = {
  comparable: { label: "Ověřeno", icon: CircleCheck, tone: "success" },
  pending_match: { label: "Shoda čeká na kontrolu", icon: CircleDashed, tone: "warning" },
  expired: { label: "Prošlá nabídka", icon: Clock, tone: "warning" },
  missing_price: { label: "Cena neuvedena", icon: CircleHelp, tone: "warning" },
  incompatible_unit: { label: "Nesrovnatelná jednotka", icon: Scale, tone: "warning" },
  foreign_currency: { label: "Chybí kurz", icon: CircleOff, tone: "warning" },
  alternative: { label: "Možná alternativa", icon: Repeat2, tone: "neutral" },
  rejected: { label: "Shoda zamítnuta", icon: CircleSlash, tone: "neutral" },
};

export function OfferStateLabel({ state }: { state: EvaluatedOffer["state"] }) {
  const { icon, tone, label } = OFFER_STATE[state];
  return (
    <Status icon={icon} tone={tone}>
      {label}
    </Status>
  );
}

/** The two-line content of a supplier price cell. Unknown values read as words, never as 0. */
export function offerCellContent(offer: EvaluatedOffer) {
  const { line, state, unitPrice, unit } = offer;
  const packDetail =
    line.packSize && line.packSize > 1 && line.originalPrice !== null
      ? `${formatWholeCzk(line.originalPrice)}/${formatQuantity(line.packSize, unit)}`
      : null;
  switch (state) {
    case "comparable":
      return {
        primary: formatPrice(unitPrice as number),
        secondary: offer.moqRaisesQuantity ? `MOQ ${formatQuantity(line.minimumOrderQuantity as number, unit)}` : packDetail,
        flag: offer.moqRaisesQuantity,
      };
    case "pending_match":
      return { primary: formatPrice(unitPrice as number), secondary: "Ověřit shodu", flag: true };
    case "expired":
      return { primary: formatPrice(unitPrice as number), secondary: "Prošlá nabídka", flag: true, muted: true };
    case "missing_price":
      return { primary: "Bez ceny", secondary: line.evidence.find((e) => e.fieldName === "Cena")?.originalValue, flag: true };
    case "incompatible_unit":
      return { primary: "Nelze srovnat", secondary: `${formatWholeCzk(line.originalPrice as number)}/${line.originalUnit}`, flag: true };
    case "foreign_currency":
      return { primary: "Chybí kurz", secondary: offer.offer.currency, flag: true };
    case "alternative":
      return { primary: unitPrice === null ? "—" : formatPrice(unitPrice), secondary: "Alternativa", muted: true };
    case "rejected":
      return { primary: "—", secondary: "Zamítnuto", muted: true };
  }
}
