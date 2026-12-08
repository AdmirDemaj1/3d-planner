/** Money is stored in minor units (fils for AED). These helpers are the only conversions in the web app. */

export function formatPrice(minor: number, currency: string, locale: string): string {
  return new Intl.NumberFormat(locale === "ar" ? "ar-AE" : "en-AE", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
  }).format(minor / 100);
}

/** Parses a major-unit amount typed by a user ("2,999.50") into integer minor units, or null. */
export function parseMajorToMinor(input: string): number | null {
  const cleaned = input.replace(/[\s,]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  return Math.round(Number(cleaned) * 100);
}

export function minorToMajorInput(minor: number): string {
  return (minor / 100).toFixed(2);
}

/** "a, b ,c" → ["a", "b", "c"] */
export function parseList(input: string): string[] {
  return input
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}
