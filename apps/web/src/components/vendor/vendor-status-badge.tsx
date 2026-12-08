"use client";

import { Badge } from "@homecraft/ui";
import { useTranslations } from "next-intl";
import type { Schemas } from "@/lib/api";

type Status = Schemas["VendorDto"]["status"];

const TONE = {
  pending: "warning",
  approved: "success",
  rejected: "danger",
  suspended: "danger",
} as const;

export function VendorStatusBadge({ status }: { status: Status }) {
  const t = useTranslations("vendorStatus");
  return (
    <Badge tone={TONE[status]} data-testid="vendor-status">
      {t(status)}
    </Badge>
  );
}

/** ISO 3166-1 alpha-2 codes offered in vendor forms (GCC first). Names come from Intl.DisplayNames. */
export const COUNTRY_CODES = [
  "AE",
  "SA",
  "QA",
  "KW",
  "BH",
  "OM",
  "EG",
  "JO",
  "LB",
  "TR",
  "IN",
  "PK",
  "CN",
  "VN",
  "MY",
  "ID",
  "TH",
  "IT",
  "DE",
  "ES",
  "FR",
  "PT",
  "PL",
  "SE",
  "DK",
  "NL",
  "BE",
  "GB",
  "US",
] as const;

export function countryName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}
